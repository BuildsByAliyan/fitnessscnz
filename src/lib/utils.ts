import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { APP_LOCALE, APP_TIMEZONE, CURRENCY_SYMBOL, WEEKDAYS } from '@/constants/config';

/* ------------------------------ Class names ------------------------------ */

/** Merge class names and resolve Tailwind conflicts (later classes win). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/* ------------------------------ Money ------------------------------ */

const pkrNumberFormat = new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 0 });

/** Format an integer PKR amount, e.g. 15000 -> "Rs 15,000". Money is never stored as floats. */
export function formatPKR(amount: number | null | undefined, withSymbol = true): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '-';
  const rounded = Math.round(amount);
  const body = pkrNumberFormat.format(Math.abs(rounded));
  const sign = rounded < 0 ? '-' : '';
  return withSymbol ? `${sign}${CURRENCY_SYMBOL} ${body}` : `${sign}${body}`;
}

/* ------------------------------ Dates (stored UTC, shown in Asia/Karachi) ------------------------------ */

export type DateInput = Date | string | number;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Convert any date input to a valid Date, or null when it cannot be parsed. */
export function toDate(input: DateInput | null | undefined): Date | null {
  if (input === null || input === undefined || input === '') return null;
  const date = input instanceof Date ? input : new Date(input);
  return Number.isNaN(date.getTime()) ? null : date;
}

/* Every formatter below uses the one fixed locale APP_LOCALE ('en-PK'). There is no language switch. */
const partsFormat = new Intl.DateTimeFormat(APP_LOCALE, {
  timeZone: APP_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

export interface KarachiParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
  second: number;
}

/** Calendar and clock parts of a moment as seen in Asia/Karachi. */
export function getKarachiParts(input: DateInput | null | undefined): KarachiParts | null {
  const date = toDate(input);
  if (!date) return null;
  const values: Record<string, number> = {};
  for (const part of partsFormat.formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return {
    year: values.year ?? 0,
    month: values.month ?? 0,
    day: values.day ?? 0,
    hour: values.hour ?? 0,
    minute: values.minute ?? 0,
    second: values.second ?? 0,
  };
}

/** "YYYY-MM-DD" calendar day in Asia/Karachi. Date-only strings are returned as they are. */
export function karachiDateKey(input: DateInput | null | undefined): string | null {
  if (typeof input === 'string' && DATE_ONLY.test(input)) return input;
  const parts = getKarachiParts(input);
  if (!parts) return null;
  const mm = String(parts.month).padStart(2, '0');
  const dd = String(parts.day).padStart(2, '0');
  return `${parts.year}-${mm}-${dd}`;
}

/** Today's calendar day in Asia/Karachi as "YYYY-MM-DD". */
export function todayKarachi(): string {
  return karachiDateKey(new Date()) ?? '';
}

/** Hour of day (0-23) in Asia/Karachi. */
export function getKarachiHour(input: DateInput | null | undefined): number | null {
  return getKarachiParts(input)?.hour ?? null;
}

/**
 * Whole calendar days from `from` to `to` in Asia/Karachi.
 * Positive when `to` is later, negative when earlier, 0 for the same day.
 */
export function daysBetween(from: DateInput, to: DateInput): number {
  const a = karachiDateKey(from);
  const b = karachiDateKey(to);
  if (!a || !b) return 0;
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  const msPerDay = 24 * 60 * 60 * 1000;
  const diff = Date.UTC(by ?? 0, (bm ?? 1) - 1, bd ?? 1) - Date.UTC(ay ?? 0, (am ?? 1) - 1, ad ?? 1);
  return Math.round(diff / msPerDay);
}

export type DateStyle = 'medium' | 'long' | 'numeric';

const mediumDateFormat = new Intl.DateTimeFormat(APP_LOCALE, {
  timeZone: APP_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const longDateFormat = new Intl.DateTimeFormat(APP_LOCALE, {
  timeZone: APP_TIMEZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const numericDateFormat = new Intl.DateTimeFormat(APP_LOCALE, {
  timeZone: APP_TIMEZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

/** "31 Oct 2026" built from parts, so the separator does not depend on the locale data of the device. */
function formatMediumDate(date: Date): string {
  const values: Record<string, string> = {};
  for (const part of mediumDateFormat.formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return `${values.day ?? ''} ${values.month ?? ''} ${values.year ?? ''}`.trim();
}

/** "31 Oct 2026" (medium), "Saturday, 31 October 2026" (long) or "31/10/2026" (numeric). */
export function formatDate(input: DateInput | null | undefined, style: DateStyle = 'medium'): string {
  const date = toDate(input);
  if (!date) return '-';
  if (style === 'long') return longDateFormat.format(date);
  if (style === 'numeric') return numericDateFormat.format(date);
  return formatMediumDate(date);
}

const timeFormat = new Intl.DateTimeFormat(APP_LOCALE, {
  timeZone: APP_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

/** Intl may emit a narrow no-break space before AM/PM; normalise it to a normal space. */
function normaliseSpaces(value: string): string {
  return value.replace(/[\u202f\u00a0]/g, ' ');
}

/** "06:15 PM" in Asia/Karachi. */
export function formatTime(input: DateInput | null | undefined): string {
  const date = toDate(input);
  return date ? normaliseSpaces(timeFormat.format(date)).toUpperCase() : '-';
}

/** "31 Oct 2026, 06:15 PM" in Asia/Karachi. */
export function formatDateTime(input: DateInput | null | undefined): string {
  const date = toDate(input);
  return date ? `${formatDate(date)}, ${formatTime(date)}` : '-';
}

/** Convert a 24 hour "HH:MM" setting (e.g. closing time) to "04:00 PM". */
export function formatClock(hhmm: string | null | undefined): string {
  if (!hhmm) return '-';
  const match = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!match) return '-';
  const hour = Number(match[1]);
  const minute = match[2] ?? '00';
  if (hour > 23) return '-';
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${String(hour12).padStart(2, '0')}:${minute} ${suffix}`;
}

/** Minutes to a short label: 85 -> "1h 25m", 120 -> "2h", 25 -> "25m". */
export function formatDuration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes) || minutes < 0) return '-';
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

/** "16:00" -> "4:00 PM", "01:00" -> "1:00 AM", "00:00" -> "12:00 AM". Returns "-" for anything else. */
export function formatTime12h(hhmm: string | null | undefined): string {
  if (!hhmm) return '-';
  const match = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!match) return '-';
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return '-';
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

/* ------------------------------ Karachi clock and midnight handling ------------------------------ */

export type WeekdayKey = (typeof WEEKDAYS)[number];

/** Index 0 is Sunday, like Date.getUTCDay(). */
const WEEKDAY_BY_UTC_INDEX: readonly WeekdayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Pakistan does not use daylight saving time, so Asia/Karachi is always UTC+5. */
const KARACHI_UTC_OFFSET_HOURS = 5;

const MINUTES_PER_DAY = 24 * 60;

export interface KarachiNow {
  /** Calendar day "YYYY-MM-DD" in Asia/Karachi. */
  date: string;
  weekday: WeekdayKey;
  /** 0 = Sunday ... 6 = Saturday. */
  weekdayIndex: number;
  /** Minutes since midnight in Asia/Karachi. */
  minutes: number;
}

/** Calendar day, weekday and minute of day right now (or at `input`) in Asia/Karachi. */
export function karachiNow(input?: DateInput): KarachiNow {
  const parts = getKarachiParts(input ?? new Date());
  const year = parts?.year ?? 1970;
  const month = parts?.month ?? 1;
  const day = parts?.day ?? 1;
  const weekdayIndex = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return {
    date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    weekday: WEEKDAY_BY_UTC_INDEX[weekdayIndex] ?? 'sun',
    weekdayIndex,
    minutes: (parts?.hour ?? 0) * 60 + (parts?.minute ?? 0),
  };
}

/** Minutes since midnight from "HH:MM" or "HH:MM:SS". Returns null for anything else. */
export function hhmmToMinutes(value: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value ?? '');
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

/**
 * True when a closing clock time is earlier than the opening clock time, which means it falls after midnight
 * on the NEXT day (evening 16:00 to 01:00, auto check-out 01:00 after an evening start of 16:00).
 */
export function isTimeAfterMidnightClosing(startHHMM: string, closingHHMM: string): boolean {
  const start = hhmmToMinutes(startHHMM);
  const closing = hhmmToMinutes(closingHHMM);
  return start !== null && closing !== null && closing < start;
}

/**
 * The exact moment a visit that STARTED on `startDate` ("YYYY-MM-DD", Karachi day) must be closed by.
 * When `closingHHMM` is earlier than `eveningStartHHMM` the closing time is on the next day,
 * for example a visit that started on the 5th is closed at 01:00 on the 6th.
 */
export function closingInstant(startDate: string, closingHHMM: string, eveningStartHHMM: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate);
  const closing = hhmmToMinutes(closingHHMM);
  if (!match || closing === null) return null;
  const nextDay = isTimeAfterMidnightClosing(eveningStartHHMM, closingHHMM) ? 1 : 0;
  const localMinutes = closing + nextDay * MINUTES_PER_DAY;
  const utcMs =
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) +
    (localMinutes - KARACHI_UTC_OFFSET_HOURS * 60) * 60_000;
  return new Date(utcMs);
}

/* ------------------------------ Text ------------------------------ */

/** Up to two initials for avatars: "Ali Raza" -> "AR", "Sana" -> "SA". */
export function initials(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = Array.from(words[0] ?? '');
  if (words.length === 1) return first.slice(0, 2).join('').toUpperCase();
  const last = Array.from(words[words.length - 1] ?? '');
  return `${first[0] ?? ''}${last[0] ?? ''}`.toUpperCase();
}

/** URL-safe slug: "Fitness SCNZ" -> "fitness-scnz". */
export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/* ------------------------------ Pakistan phone numbers ------------------------------ */

/**
 * Normalise a Pakistani phone number to "+92XXXXXXXXXX", or null when it is not valid.
 * Accepts "0300 1234567", "+92 300 1234567", "0092-300-1234567", "300-1234567" and landlines like "021 35123456".
 */
export function normalizePkPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);

  let national: string;
  if (digits.startsWith('92') && digits.length >= 11) {
    national = digits.slice(2);
  } else if (digits.startsWith('0')) {
    national = digits.slice(1);
  } else {
    national = digits;
  }

  const isMobile = /^3\d{9}$/.test(national);
  const isLandline = /^[2-9]\d{8,9}$/.test(national) && !national.startsWith('3');
  return isMobile || isLandline ? `+92${national}` : null;
}

/** True when the value is a valid Pakistani mobile number (03xx). */
export function isPkMobile(raw: string | null | undefined): boolean {
  const normalised = normalizePkPhone(raw);
  return normalised !== null && /^\+923\d{9}$/.test(normalised);
}

/** Build a wa.me link, e.g. https://wa.me/923001234567?text=Hello. Returns null for an invalid number. */
export function buildWhatsAppLink(phone: string | null | undefined, message?: string): string | null {
  const normalised = normalizePkPhone(phone);
  if (!normalised) return null;
  const base = `https://wa.me/${normalised.slice(1)}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

/** Build a tel: link for the call buttons. Returns null for an invalid number. */
export function buildTelLink(phone: string | null | undefined): string | null {
  const normalised = normalizePkPhone(phone);
  return normalised ? `tel:${normalised}` : null;
}
