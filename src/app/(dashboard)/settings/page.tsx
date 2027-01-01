'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  Bell,
  Building2,
  Clock,
  Download,
  ImagePlus,
  Lock,
  Package as PackageIcon,
  Pencil,
  Plus,
  ScanLine,
  Smartphone,
  Trash2,
  Users,
  UserX,
} from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { GYM_ASSETS_BUCKET, removeGymImages } from '@/components/forms/MachineIssueForm';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea, type SelectOption } from '@/components/ui/Input';
import { ConfirmModal, Modal } from '@/components/ui/Modal';
import { Table, type TableColumn } from '@/components/ui/Table';
import {
  DEFAULT_SETTINGS,
  GYM_PRICING,
  INACTIVE_AFTER_DAYS_OPTIONS,
  MEMBER_TYPES,
  PACKAGE_DURATIONS,
  ROLES,
  WEEKDAYS,
  WHATSAPP_MODES,
} from '@/constants/config';
import { LOGO_MARK_SRC } from '@/constants/brand';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import {
  cn,
  formatPKR,
  formatTime12h,
  hhmmToMinutes,
  isPkMobile,
  isTimeAfterMidnightClosing,
  normalizePkPhone,
} from '@/lib/utils';
import { settingsSchema, type Settings, type WhatsappMode, type WorkingDay } from '@/types/expense';
import type { Gym, MemberType, Package as GymPackage, Profile, UserRole } from '@/types/member';

/*
 * Settings (owner only). Seven tabs:
 *   Gym profile, Timings (two sessions, working days, auto check-out), Packages (with admission fee),
 *   Attendance rules, Auto-inactive rule, Users and roles, Notifications mode.
 * Gym profile saves to `gyms`, packages to `packages`, users to `profiles`; the four rule tabs share one
 * `settings` row and one Save bar. Row level security lets only the owner write any of it.
 *
 * Timings: the evening session can end after midnight (16:00 to 01:00), so an evening end that is earlier
 * than its start is valid and means "next day". opening_time and closing_time stay in the row for
 * compatibility: opening_time = morning start, closing_time = evening end.
 */

/* ------------------------------ Texts ------------------------------ */

const GYM_FIRST_PAYMENT = formatPKR(GYM_PRICING.firstPayment);
const GYM_MONTHLY_FEE = formatPKR(GYM_PRICING.monthlyFee);
const GYM_ADMISSION_FEE = formatPKR(GYM_PRICING.admissionFee);

const TEXT = {
  subtitle: 'Control how your gym runs: branding, timings, packages, rules and team.',
  ownerOnlyTitle: 'Settings are for the owner',
  ownerOnlyText: 'Gym rules, prices and users can only be changed by the owner. Ask the owner if something needs to change.',
  loadError: 'Could not load the settings. Check your connection and try again.',
  tabListLabel: 'Settings sections',
  unsaved: 'You have unsaved changes',
  discard: 'Discard',
  saveChanges: 'Save changes',
  saved: 'Settings saved',
  saveFailed: 'Could not save the settings. Please try again.',
  fixErrors: 'Please fix the highlighted fields.',
  tabs: {
    gym: 'Gym profile',
    timings: 'Timings and check-out',
    packages: 'Packages',
    attendance: 'Attendance rules',
    inactive: 'Auto-inactive',
    users: 'Users and roles',
    notifications: 'Notifications',
  },

  gymTitle: 'Gym profile',
  gymIntro: 'Your name, logo and colour appear on the website, member cards and receipts.',
  gymName: 'Gym name',
  tagline: 'Tagline',
  accent: 'Accent colour',
  accentHint: 'Used for buttons and highlights. Pick a bright colour that reads well on the dark theme.',
  hexCode: 'Hex code',
  useDefaultAccent: 'Use Gymora lime',
  previewLabel: 'Preview',
  previewButton: 'Join now',
  contrast: 'Contrast on dark: {ratio}:1',
  phone: 'Phone',
  whatsapp: 'WhatsApp number',
  address: 'Address',
  city: 'City',
  facebook: 'Facebook page link',
  mapLink: 'Map link',
  logoTitle: 'Logo',
  logoHint: 'A PNG with a transparent background works best (shown on dark surfaces). Maximum 2 MB.',
  chooseLogo: 'Choose logo',
  replaceLogo: 'Replace logo',
  removeLogo: 'Use default logo',
  logoPending: 'The new logo is saved with the profile.',
  logoWillReset: 'The default logo will be used after saving.',
  saveProfile: 'Save gym profile',
  profileSaved: 'Gym profile saved',
  profileFailed: 'Could not save the gym profile. Please try again.',
  nameInvalid: 'Enter the gym name (2 to 100 characters).',
  taglineLong: 'Keep the tagline under 140 characters.',
  accentInvalid: 'Use a hex colour like #FF1F3D.',
  accentDark: 'That colour is too dark to read on the dark theme. Choose a brighter one.',
  phoneInvalid: 'Enter a valid phone number.',
  whatsappInvalid: 'Use a Pakistani mobile number like 0300 1234567.',
  urlInvalid: 'Enter a full link that starts with https://',
  addressLong: 'Keep the address under 200 characters.',
  cityLong: 'Keep the city under 60 characters.',
  logoType: 'Choose a PNG, JPG or WebP logo.',
  logoSize: 'The logo is too big. Choose one under 2 MB.',
  logoUploadFailed: 'Could not upload the logo. Check your connection and try again.',

  timingsTitle: 'Timings and auto check-out',
  timingsIntro: 'The two gym sessions, the working days, and the time when visits that are still open are closed automatically.',
  summaryLabel: 'Opening hours',
  sessionsHeading: 'Sessions',
  morningSession: 'Morning session',
  eveningSession: 'Evening session',
  morningStart: 'Morning start',
  morningEnd: 'Morning end',
  eveningStart: 'Evening start',
  eveningEnd: 'Evening end',
  endsNextDay: 'Ends next day (after midnight)',
  eveningEndHint: 'An end time earlier than the start, such as 1:00 AM, means after midnight.',
  closedBetween: 'Closed from {from} to {to}',
  workingDaysHeading: 'Working days',
  workingDaysHint: 'The gym is open on the days that are switched on. Sunday is closed by default.',
  daysRequired: 'Choose at least one working day.',
  checkoutHeading: 'Auto check-out',
  autoCheckoutHint:
    'Visits still open after the closing time are closed at this time. The daily job runs at 1:20 AM (Karachi time), so keep this at or before 1:20 AM.',
  timeFormat: 'Use the format HH:MM (24 hour).',
  morningOrder: 'The morning session must end after it starts.',
  eveningSame: 'The evening session cannot start and end at the same time.',
  sessionsOverlap: 'The evening session must start after the morning session ends.',
  eveningTooLate: 'An evening that ends after midnight must end before the morning session starts.',
  checkoutBeforeClosing: 'Auto check-out cannot be earlier than the evening closing time.',
  checkoutTooLate: 'Auto check-out must be before the morning session starts.',

  attendanceTitle: 'Attendance rules',
  attendanceIntro: 'How the gate scanner treats repeat scans, unpaid fees and entry-only or exit-only devices.',
  unpaidHint: 'On: unpaid or expired members get in with a red warning. Off: the scanner blocks them.',
  gapHint: 'A second scan of the same card inside this time is ignored. 0 turns the guard off.',
  twoScannerHint: 'On: one scanner for entry and another for exit. Off: every scan toggles check-in and check-out.',
  rangeError: 'Enter a whole number from {min} to {max}.',

  inactiveTitle: 'Auto-inactive rule',
  inactiveIntro: 'Members with no visit for the chosen number of days become inactive and leave the active list. Nothing is ever deleted.',
  daysSuffix: '{count} days',
  warningOrder: 'The first warning must come before the final warning, and both before the inactive day.',
  applyOneRequired: 'Choose gym members, karate students or both.',
  warningsAdjusted: 'Warning days were adjusted to {first} and {final}.',
  appliesTo: 'Applies to',
  exemptions: 'Exemptions and returns',
  warningsHint: 'Members get a WhatsApp reminder at both warning days.',

  notificationsTitle: 'Notifications mode',
  notificationsIntro: 'Choose how WhatsApp reminders and announcements are sent, and when fee reminders go out.',
  linkDesc: 'You tap a button and WhatsApp opens with the message ready. Works with any phone, no setup.',
  apiDesc:
    'Messages are sent from the server in bulk. Needs WhatsApp Cloud API keys on the server; without them Gymora falls back to click-to-send links.',
  feesSection: 'Fee reminders',
  feeDueHint: 'Fees are due on this day of every month (1 to 28).',
  feeReminderHint: 'A reminder goes out this many days before the due date (0 to 15).',

  packagesTitle: 'Packages',
  packagesIntro: 'The prices you offer. Active packages also appear in the website pricing section.',
  packagesGymNote: `Gym: one monthly package. Members pay ${GYM_FIRST_PAYMENT} to join (admission ${GYM_ADMISSION_FEE} + first month ${GYM_MONTHLY_FEE}), then ${GYM_MONTHLY_FEE} every month. Karate packages stay as they are.`,
  addPackage: 'Add package',
  editPackage: 'Edit package',
  packagesCaption: 'Membership packages',
  colPackage: 'Package',
  colSection: 'Section',
  colDuration: 'Duration',
  colPrice: 'Price',
  colAdmission: 'Admission',
  colStatus: 'Status',
  colActions: 'Actions',
  statusActive: 'Active',
  statusHidden: 'Hidden',
  pkgName: 'Package name',
  pkgSection: 'Section',
  pkgDuration: 'Duration',
  pkgPrice: 'Price (Rs, whole number)',
  pkgAdmission: 'Admission fee (Rs)',
  pkgAdmissionHint: 'Charged once, together with the first month. Use 0 for none.',
  pkgAdmissionInvalid: 'Enter the admission fee as a whole number of rupees (0 or more).',
  pkgDurationInvalid: 'Choose a duration from 1 to 60 months.',
  pkgGymDurationHint: 'Gym membership is billed monthly.',
  firstPayment: 'First payment',
  laterMonths: 'Every month after',
  pkgFeatures: 'What is included (one per line)',
  pkgFeaturesHint: 'Up to 8 lines. Shown on the website pricing card.',
  pkgSort: 'Display order',
  pkgSortHint: 'Smaller numbers appear first.',
  pkgActive: 'Show this package',
  pkgActiveHint: 'Hidden packages cannot be chosen for new members and are not shown on the website.',
  pkgNameInvalid: 'Enter a package name (2 to 60 characters).',
  pkgPriceInvalid: 'Enter the price as a whole number of rupees.',
  pkgFeaturesInvalid: 'Use up to 8 lines, each under 80 characters.',
  pkgSortInvalid: 'Enter a whole number from 0 to 999.',
  packageAdded: 'Package added',
  packageUpdated: 'Package saved',
  packageFailed: 'Could not save the package. Please try again.',
  deleteTitle: 'Delete "{name}"?',
  deleteText: 'The package is removed for good. This cannot be undone.',
  deleteConfirm: 'Delete package',
  inUseTitle: 'This package is in use',
  inUseText: '{count} members are on "{name}". Hide it instead, so they keep their history.',
  hidePackage: 'Hide package',
  packageDeleted: 'Package deleted',
  packageHidden: 'Package hidden',
  deleteFailed: 'Could not delete the package. Please try again.',
  packagesEmptyTitle: 'No packages yet',
  packagesEmptyHint: 'Add your first package so new members can be admitted with a price.',
  monthOne: 'month',
  monthMany: 'months',

  usersTitle: 'Users and roles',
  usersIntro: 'Everyone who can log in to this gym. Only the owner can change roles or switch people off.',
  usersCaption: 'Team members',
  colUser: 'User',
  colPhone: 'Phone',
  colRole: 'Role',
  colAccess: 'Access',
  you: 'You',
  roleOwnerDesc: 'Owner: everything, including money, reports and settings.',
  roleAdminDesc: 'Admin: daily work such as members, fees, attendance, admissions, machines and notifications.',
  roleTrainerDesc: 'Trainer: attendance and karate for their own batches.',
  addUserNote:
    'To add a new login, create the user in Supabase Auth and link it to this gym with a profile (supabase/seed.sql shows how). It appears here as soon as it is linked.',
  roleChanged: 'Role updated',
  accessChanged: 'Access updated',
  userFailed: 'Could not update the user. Please try again.',
  userDenied: 'Only the owner can change roles or switch users off.',
  selfLocked: 'You cannot change your own role or access.',
  deactivateTitle: 'Switch off {name}?',
  deactivateText: 'They will no longer be able to log in. Their history stays.',
  deactivateConfirm: 'Switch off',
  makeOwnerTitle: 'Make {name} an owner?',
  makeOwnerText: 'Owners see money, reports and settings, and can change roles.',
  makeOwnerConfirm: 'Make owner',
  usersEmptyTitle: 'No users found',
  usersEmptyHint: 'Link a login to this gym to see it here.',
  switchOn: 'Switch on {name}',
  switchOff: 'Switch off {name}',
  roleOf: 'Role of {name}',

  installHint: 'Add Gymora to your home screen for quick access, even on the gate tablet.',
  installButton: 'Install',
  installed: 'Installed on this device',
  offlineReady: 'The app shell works offline',
  installManual: 'If the Install button does not show, open the browser menu and choose Install app or Add to Home Screen.',
  installIos: 'On iPhone: tap Share, then Add to Home Screen.',
};

type SettingsText = typeof TEXT;


function fill(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = params[key];
    return value === undefined ? match : String(value);
  });
}

/* ------------------------------ Tabs ------------------------------ */

type TabKey = 'gym' | 'timings' | 'packages' | 'attendance' | 'inactive' | 'users' | 'notifications';

const TAB_ORDER: readonly TabKey[] = ['gym', 'timings', 'packages', 'attendance', 'inactive', 'users', 'notifications'];

const TAB_ICONS: Record<TabKey, ReactNode> = {
  gym: <Building2 className="size-4" aria-hidden="true" />,
  timings: <Clock className="size-4" aria-hidden="true" />,
  packages: <PackageIcon className="size-4" aria-hidden="true" />,
  attendance: <ScanLine className="size-4" aria-hidden="true" />,
  inactive: <UserX className="size-4" aria-hidden="true" />,
  users: <Users className="size-4" aria-hidden="true" />,
  notifications: <Bell className="size-4" aria-hidden="true" />,
};

/* ------------------------------ Settings draft ------------------------------ */

const NUMBER_FIELDS = {
  double_scan_gap_minutes: { min: 0, max: 60 },
  inactive_after_days: { min: 7, max: 365 },
  inactive_warning_days: { min: 1, max: 364 },
  inactive_final_warning_days: { min: 1, max: 364 },
  fee_due_day: { min: 1, max: 28 },
  fee_reminder_days_before: { min: 0, max: 15 },
} as const;

type NumberKey = keyof typeof NUMBER_FIELDS;

const TIME_KEYS = ['morning_start', 'morning_end', 'evening_start', 'evening_end', 'auto_checkout_time'] as const;
type TimeKey = (typeof TIME_KEYS)[number];

type BooleanKey =
  | 'allow_unpaid_entry'
  | 'two_scanner_mode'
  | 'auto_inactive_enabled'
  | 'apply_to_gym'
  | 'apply_to_karate'
  | 'exempt_paid_members'
  | 'reactivation_requires_new_admission';

type SettingsDraft = Record<NumberKey, string> &
  Record<TimeKey, string> &
  Record<BooleanKey, boolean> & { whatsapp_mode: WhatsappMode; working_days: WorkingDay[] };

type DraftKey = keyof SettingsDraft;
type SettingsErrors = Partial<Record<DraftKey, string>>;

/** The settings row without its bookkeeping fields. This is what the database may still hold (new fields optional). */
type SettingsBase = Omit<Settings, 'id' | 'gym_id' | 'gym_name' | 'updated_at'>;

type SessionKey = 'morning_start' | 'morning_end' | 'evening_start' | 'evening_end' | 'working_days';

/** The same values with the session fields REQUIRED, as the page needs them. */
type SettingsValues = SettingsBase & Required<Pick<Settings, SessionKey>>;

/** Fills the session fields from the defaults when an older row does not have them yet. */
function normalizeSettings(row: SettingsBase): SettingsValues {
  return {
    ...row,
    morning_start: row.morning_start ?? DEFAULT_SETTINGS.morning_start,
    morning_end: row.morning_end ?? DEFAULT_SETTINGS.morning_end,
    evening_start: row.evening_start ?? DEFAULT_SETTINGS.evening_start,
    evening_end: row.evening_end ?? DEFAULT_SETTINGS.evening_end,
    working_days: row.working_days ?? DEFAULT_SETTINGS.working_days,
  };
}

const FIELD_TAB: Record<DraftKey, TabKey> = {
  morning_start: 'timings',
  morning_end: 'timings',
  evening_start: 'timings',
  evening_end: 'timings',
  working_days: 'timings',
  auto_checkout_time: 'timings',
  allow_unpaid_entry: 'attendance',
  double_scan_gap_minutes: 'attendance',
  two_scanner_mode: 'attendance',
  auto_inactive_enabled: 'inactive',
  inactive_after_days: 'inactive',
  inactive_warning_days: 'inactive',
  inactive_final_warning_days: 'inactive',
  apply_to_gym: 'inactive',
  apply_to_karate: 'inactive',
  exempt_paid_members: 'inactive',
  reactivation_requires_new_admission: 'inactive',
  fee_due_day: 'notifications',
  fee_reminder_days_before: 'notifications',
  whatsapp_mode: 'notifications',
};

function toDraft(values: SettingsValues): SettingsDraft {
  return {
    morning_start: values.morning_start,
    morning_end: values.morning_end,
    evening_start: values.evening_start,
    evening_end: values.evening_end,
    working_days: WEEKDAYS.filter((day) => values.working_days.includes(day)),
    auto_checkout_time: values.auto_checkout_time,
    allow_unpaid_entry: values.allow_unpaid_entry,
    double_scan_gap_minutes: String(values.double_scan_gap_minutes),
    two_scanner_mode: values.two_scanner_mode,
    auto_inactive_enabled: values.auto_inactive_enabled,
    inactive_after_days: String(values.inactive_after_days),
    inactive_warning_days: String(values.inactive_warning_days),
    inactive_final_warning_days: String(values.inactive_final_warning_days),
    apply_to_gym: values.apply_to_gym,
    apply_to_karate: values.apply_to_karate,
    exempt_paid_members: values.exempt_paid_members,
    reactivation_requires_new_admission: values.reactivation_requires_new_admission,
    fee_due_day: String(values.fee_due_day),
    fee_reminder_days_before: String(values.fee_reminder_days_before),
    whatsapp_mode: values.whatsapp_mode,
  };
}

function wholeNumber(value: string): number {
  const trimmed = value.trim();
  return /^\d{1,6}$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

function isNumberKey(key: string): key is NumberKey {
  return key in NUMBER_FIELDS;
}

function isTimeKey(key: string): key is TimeKey {
  return (TIME_KEYS as readonly string[]).includes(key);
}

function isDraftKey(key: string): key is DraftKey {
  return key in FIELD_TAB;
}

/** opening_time and closing_time are filled from the sessions, so their errors belong to the session fields. */
function draftKeyOf(key: string): DraftKey | null {
  if (key === 'opening_time') return 'morning_start';
  if (key === 'closing_time') return 'evening_end';
  return isDraftKey(key) ? key : null;
}

const MINUTES_PER_DAY = 24 * 60;

/**
 * Rules that need several times at once. The evening may end after midnight, so its end is NOT compared
 * with its start; it is compared with the next morning instead. Only runs when every time is valid HH:MM.
 */
function checkSessions(draft: SettingsDraft, text: SettingsText, errors: SettingsErrors): void {
  const morningStart = hhmmToMinutes(draft.morning_start);
  const morningEnd = hhmmToMinutes(draft.morning_end);
  const eveningStart = hhmmToMinutes(draft.evening_start);
  const eveningEnd = hhmmToMinutes(draft.evening_end);
  const checkout = hhmmToMinutes(draft.auto_checkout_time);
  if (
    morningStart === null ||
    morningEnd === null ||
    eveningStart === null ||
    eveningEnd === null ||
    checkout === null
  ) {
    return;
  }

  if (morningEnd <= morningStart && !errors.morning_end) errors.morning_end = text.morningOrder;
  if (morningEnd > eveningStart && !errors.evening_start) errors.evening_start = text.sessionsOverlap;

  if (eveningEnd === eveningStart) {
    if (!errors.evening_end) errors.evening_end = text.eveningSame;
    return;
  }

  const crossesMidnight = eveningEnd < eveningStart;
  if (crossesMidnight && eveningEnd > morningStart && !errors.evening_end) errors.evening_end = text.eveningTooLate;

  // Closing and check-out times that are earlier than the evening start belong to the next day.
  const closingAt = crossesMidnight ? eveningEnd + MINUTES_PER_DAY : eveningEnd;
  const checkoutAt = checkout < eveningStart ? checkout + MINUTES_PER_DAY : checkout;
  if (errors.auto_checkout_time) return;
  if (checkoutAt < closingAt) errors.auto_checkout_time = text.checkoutBeforeClosing;
  else if (checkoutAt > MINUTES_PER_DAY + morningStart) errors.auto_checkout_time = text.checkoutTooLate;
}

type ParsedSettings = { ok: true; values: SettingsValues } | { ok: false; errors: SettingsErrors };

/** Checks the draft with the shared settingsSchema, then with the rules that need two fields at once. */
function parseSettingsDraft(draft: SettingsDraft, text: SettingsText): ParsedSettings {
  const candidate = {
    opening_time: draft.morning_start,
    closing_time: draft.evening_end,
    auto_checkout_time: draft.auto_checkout_time,
    morning_start: draft.morning_start,
    morning_end: draft.morning_end,
    evening_start: draft.evening_start,
    evening_end: draft.evening_end,
    working_days: draft.working_days,
    allow_unpaid_entry: draft.allow_unpaid_entry,
    double_scan_gap_minutes: wholeNumber(draft.double_scan_gap_minutes),
    two_scanner_mode: draft.two_scanner_mode,
    auto_inactive_enabled: draft.auto_inactive_enabled,
    inactive_after_days: wholeNumber(draft.inactive_after_days),
    inactive_warning_days: wholeNumber(draft.inactive_warning_days),
    inactive_final_warning_days: wholeNumber(draft.inactive_final_warning_days),
    apply_to_gym: draft.apply_to_gym,
    apply_to_karate: draft.apply_to_karate,
    exempt_paid_members: draft.exempt_paid_members,
    reactivation_requires_new_admission: draft.reactivation_requires_new_admission,
    fee_due_day: wholeNumber(draft.fee_due_day),
    fee_reminder_days_before: wholeNumber(draft.fee_reminder_days_before),
    whatsapp_mode: draft.whatsapp_mode,
  };

  const errors: SettingsErrors = {};
  const result = settingsSchema.safeParse(candidate);

  if (!result.success) {
    for (const issue of result.error.issues) {
      const key = draftKeyOf(String(issue.path[0] ?? ''));
      if (!key || errors[key]) continue;
      if (issue.code === 'custom') {
        errors[key] = text.warningOrder;
      } else if (isNumberKey(key)) {
        errors[key] = fill(text.rangeError, NUMBER_FIELDS[key]);
      } else if (isTimeKey(key)) {
        errors[key] = text.timeFormat;
      } else if (key === 'working_days') {
        errors[key] = text.daysRequired;
      } else {
        errors[key] = text.saveFailed;
      }
    }
  }

  checkSessions(draft, text, errors);
  if (draft.auto_inactive_enabled && !draft.apply_to_gym && !draft.apply_to_karate) {
    errors.apply_to_gym = text.applyOneRequired;
  }

  if (!result.success || Object.keys(errors).length > 0) return { ok: false, errors };

  const { gym_name: ignoredName, ...values } = result.data;
  void ignoredName;
  return { ok: true, values };
}

/** Which settings changed, as { before, after } objects for the audit log. */
function settingsDiff(
  before: SettingsValues,
  after: SettingsValues,
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const previous: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  (Object.keys(after) as Array<keyof SettingsValues>).forEach((key) => {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      previous[key] = before[key];
      next[key] = after[key];
    }
  });
  return { before: previous, after: next };
}

/* ------------------------------ Gym profile draft ------------------------------ */

const GYM_COLUMNS =
  'id, slug, name, tagline, logo_url, accent_color, phone, whatsapp, address, city, facebook_url, map_url, timezone, plan, created_at';
const PROFILE_COLUMNS = 'id, gym_id, full_name, role, phone, email, photo_url, is_active, created_at';

const DEFAULT_ACCENT = '#FF1F3D';
const NEAR_BLACK = '#0C1010';
const MIN_ACCENT_CONTRAST = 3;
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const ACCEPTED_LOGOS = ['image/png', 'image/jpeg', 'image/webp'] as const;
const LOGO_EXTENSIONS: Record<(typeof ACCEPTED_LOGOS)[number], string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
const PUBLIC_OBJECT_MARKER = `/storage/v1/object/public/${GYM_ASSETS_BUCKET}/`;

interface GymDraft {
  name: string;
  tagline: string;
  accent_color: string;
  phone: string;
  whatsapp: string;
  address: string;
  city: string;
  facebook_url: string;
  map_url: string;
}

type GymErrors = Partial<Record<keyof GymDraft, string>>;

function toGymDraft(gym: Gym): GymDraft {
  return {
    name: gym.name,
    tagline: gym.tagline ?? '',
    accent_color: gym.accent_color,
    phone: gym.phone ?? '',
    whatsapp: gym.whatsapp ?? '',
    address: gym.address ?? '',
    city: gym.city ?? '',
    facebook_url: gym.facebook_url ?? '',
    map_url: gym.map_url ?? '',
  };
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

/** WCAG contrast ratio between the accent and the near-black dark theme background. Infinity for an invalid colour. */
function contrastOnDark(hex: string): number {
  if (!HEX_COLOR.test(hex)) return Number.POSITIVE_INFINITY;
  const accent = luminance(hex);
  const dark = luminance(NEAR_BLACK);
  return (Math.max(accent, dark) + 0.05) / (Math.min(accent, dark) + 0.05);
}

/** Readable text colour on top of the accent, same rule as the dashboard layout. */
function inkOn(hex: string): string {
  return HEX_COLOR.test(hex) && luminance(hex) > 0.4 ? NEAR_BLACK : '#FFFFFF';
}

function buildGymSchema(text: SettingsText) {
  const optionalLink = z
    .string()
    .trim()
    .max(300, text.urlInvalid)
    .refine((value) => value === '' || isHttpsUrl(value), text.urlInvalid);

  return z.object({
    name: z.string().trim().min(2, text.nameInvalid).max(100, text.nameInvalid),
    tagline: z.string().trim().max(140, text.taglineLong),
    accent_color: z
      .string()
      .trim()
      .regex(HEX_COLOR, text.accentInvalid)
      .refine((value) => contrastOnDark(value) >= MIN_ACCENT_CONTRAST, text.accentDark),
    phone: z
      .string()
      .trim()
      .max(30, text.phoneInvalid)
      .refine((value) => value === '' || normalizePkPhone(value) !== null, text.phoneInvalid),
    whatsapp: z
      .string()
      .trim()
      .max(30, text.whatsappInvalid)
      .refine((value) => value === '' || isPkMobile(value), text.whatsappInvalid),
    address: z.string().trim().max(200, text.addressLong),
    city: z.string().trim().max(60, text.cityLong),
    facebook_url: optionalLink,
    map_url: optionalLink,
  });
}

function isGymKey(key: string): key is keyof GymDraft {
  return ['name', 'tagline', 'accent_color', 'phone', 'whatsapp', 'address', 'city', 'facebook_url', 'map_url'].includes(key);
}

/** Path of a file inside the gym-assets bucket, taken from its public URL. Null for any other address. */
function storagePathFromUrl(url: string | null, gymId: string): string | null {
  if (!url) return null;
  const index = url.indexOf(PUBLIC_OBJECT_MARKER);
  if (index === -1) return null;
  const path = decodeURIComponent(url.slice(index + PUBLIC_OBJECT_MARKER.length).split('?')[0] ?? '');
  return path.startsWith(`${gymId}/`) ? path : null;
}

/* ------------------------------ Packages and users ------------------------------ */

const packageSchema = z.object({
  name: z.string().trim().min(2).max(60),
  type: z.enum(MEMBER_TYPES),
  duration_months: z.number().int().min(1).max(60),
  price: z.number().int().min(0).max(10_000_000),
  admission_fee: z.number().int().min(0).max(10_000_000),
  features: z.array(z.string().trim().min(1).max(80)).max(8),
  sort_order: z.number().int().min(0).max(999),
  is_active: z.boolean(),
});

interface PackageDraft {
  name: string;
  type: MemberType;
  duration_months: string;
  price: string;
  admission_fee: string;
  features: string;
  sort_order: string;
  is_active: boolean;
}

type PackageErrors = Partial<
  Record<'name' | 'duration_months' | 'price' | 'admission_fee' | 'features' | 'sort_order', string>
>;

/** A new package starts as the gym monthly package: Rs 800 a month plus the Rs 200 admission fee. */
function emptyPackageDraft(): PackageDraft {
  return {
    name: '',
    type: 'gym',
    duration_months: '1',
    price: String(GYM_PRICING.monthlyFee),
    admission_fee: String(GYM_PRICING.admissionFee),
    features: '',
    sort_order: '0',
    is_active: true,
  };
}

function toPackageDraft(pkg: GymPackage): PackageDraft {
  return {
    name: pkg.name,
    type: pkg.type,
    duration_months: String(pkg.duration_months),
    price: String(pkg.price),
    admission_fee: String(pkg.admission_fee ?? 0),
    features: pkg.features.join('\n'),
    sort_order: String(pkg.sort_order),
    is_active: pkg.is_active,
  };
}

function sortPackages(list: readonly GymPackage[]): GymPackage[] {
  return [...list].sort(
    (a, b) => a.type.localeCompare(b.type) || a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at),
  );
}

function monthsLabel(count: number, text: SettingsText): string {
  return `${count} ${count === 1 ? text.monthOne : text.monthMany}`;
}

/* ------------------------------ Data ------------------------------ */

interface PageData {
  gym: Gym;
  settings: Settings | null;
  packages: GymPackage[];
  team: Profile[];
}

async function fetchPageData(gymId: string): Promise<PageData> {
  const supabase = createClient();
  const [gymResult, settingsResult, packagesResult, teamResult] = await Promise.all([
    supabase.from('gyms').select(GYM_COLUMNS).eq('id', gymId).maybeSingle(),
    supabase.from('settings').select('*').eq('gym_id', gymId).maybeSingle(),
    supabase.from('packages').select('*').eq('gym_id', gymId).order('type').order('sort_order').order('created_at'),
    supabase.from('profiles').select(PROFILE_COLUMNS).eq('gym_id', gymId).order('created_at'),
  ]);

  if (gymResult.error || !gymResult.data || settingsResult.error || packagesResult.error || teamResult.error) {
    throw new Error('settings');
  }

  return {
    gym: gymResult.data as Gym,
    settings: (settingsResult.data as Settings | null) ?? null,
    packages: (packagesResult.data ?? []) as GymPackage[],
    team: (teamResult.data ?? []) as Profile[],
  };
}

/** Best-effort audit entry. A failed log never blocks the change itself. */
async function writeAudit(
  gymId: string,
  userId: string,
  action: string,
  tableName: string,
  recordId: string | null,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): Promise<void> {
  try {
    await createClient().from('audit_logs').insert({
      gym_id: gymId,
      user_id: userId,
      actor: 'user',
      action,
      table_name: tableName,
      record_id: recordId,
      old_value: before,
      new_value: after,
    });
  } catch {
    // The audit trail is secondary; the change already succeeded.
  }
}

/* ------------------------------ Small building blocks ------------------------------ */

interface SwitchProps {
  id: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
  describedBy?: string;
}

/** Accessible on/off switch. Only transform and colour animate. */
function Switch({ id, checked, onChange, label, disabled = false, describedBy }: SwitchProps) {
  return (
    <button suppressHydrationWarning
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-7 w-12 shrink-0 rounded-full border transition-colors duration-300 ease-out-expo',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        'disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'border-accent bg-accent' : 'border-border/60 bg-soft-black',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'absolute left-0.5 top-0.5 size-5 rounded-full transition-transform duration-300 ease-out-expo motion-reduce:transition-none',
          checked ? 'translate-x-5 bg-accent-ink' : 'bg-white',
        )}
      />
    </button>
  );
}

interface ToggleRowProps {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}

function ToggleRow({ id, label, hint, error, checked, onChange, disabled = false }: ToggleRowProps) {
  const messageId = `${id}-message`;
  return (
    <div>
      <div
        className={cn(
          'flex items-start justify-between gap-4 rounded-3xl border bg-tile p-4',
          error ? 'border-danger' : 'border-border/40',
          disabled && 'opacity-60',
        )}
      >
        <div className="min-w-0">
          <label htmlFor={id} className={cn('block text-[15px] font-semibold leading-snug', !disabled && 'cursor-pointer')}>
            {label}
          </label>
          {hint && (
            <p id={messageId} className="mt-1 text-sm text-muted">
              {hint}
            </p>
          )}
        </div>
        <Switch id={id} checked={checked} onChange={onChange} disabled={disabled} describedBy={hint ? messageId : undefined} />
      </div>
      {error && (
        <p role="alert" className="mt-1.5 px-1 text-sm font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function Panel({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-6 rounded-container border border-border/40 bg-surface p-5 sm:p-7">
      <div>
        <h2 className="text-xl font-semibold tracking-display sm:text-2xl">{title}</h2>
        <p className="mt-1.5 max-w-2xl text-muted">{intro}</p>
      </div>
      {children}
    </section>
  );
}

function Subheading({ children }: { children: ReactNode }) {
  return <h3 className="text-sm font-semibold uppercase tracking-wider text-muted">{children}</h3>;
}

function ErrorBanner({ message, onRetry, retryLabel }: { message: string; onRetry: () => void; retryLabel: string }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-3xl border border-danger/40 bg-danger/15 p-5 sm:flex-row sm:items-center sm:justify-between">
      <p className="font-semibold text-danger">{message}</p>
      <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={onRetry}>
        {retryLabel}
      </Button>
    </div>
  );
}

function PageSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-6">
      <div className="flex gap-2 overflow-hidden">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="skeleton h-11 w-36 shrink-0 rounded-full" />
        ))}
      </div>
      <div className="skeleton h-[26rem] rounded-container" />
    </div>
  );
}

/* ------------------------------ Install card ------------------------------ */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function isBeforeInstallPrompt(event: Event): event is BeforeInstallPromptEvent {
  return 'prompt' in event && typeof (event as { prompt?: unknown }).prompt === 'function';
}

function InstallCard({ title, text }: { title: string; text: SettingsText }) {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState<boolean>(false);
  const [offlineReady, setOfflineReady] = useState<boolean>(false);
  const [isIos, setIsIos] = useState<boolean>(false);

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    setIsIos(/iphone|ipad|ipod/i.test(navigator.userAgent));

    const onPrompt = (event: Event): void => {
      if (!isBeforeInstallPrompt(event)) return;
      event.preventDefault();
      setInstallEvent(event);
    };
    const onInstalled = (): void => {
      setInstalled(true);
      setInstallEvent(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    // PwaManager keeps the browser's install offer, so it is still here when this page opens later.
    const remembered = (window as Window & { __gymoraInstall?: unknown }).__gymoraInstall;
    if (remembered && isBeforeInstallPrompt(remembered as Event)) setInstallEvent(remembered as BeforeInstallPromptEvent);

    let cancelled = false;
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then(() => navigator.serviceWorker.ready)
        .then(() => {
          if (!cancelled) setOfflineReady(true);
        })
        .catch(() => {
          if (!cancelled) setOfflineReady(false);
        });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function install(): Promise<void> {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === 'accepted') setInstalled(true);
    setInstallEvent(null);
  }

  return (
    <section
      aria-label={title}
      className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
    >
      <div className="flex items-start gap-4">
        <span aria-hidden="true" className="flex size-12 shrink-0 items-center justify-center rounded-full bg-tile text-accent">
          <Smartphone className="size-6" />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-display">{title}</h2>
          <p className="mt-1 text-sm text-muted">{text.installHint}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {installed && (
              <Badge variant="active" size="sm" dot>
                {text.installed}
              </Badge>
            )}
            {offlineReady && (
              <Badge variant="info" size="sm">
                {text.offlineReady}
              </Badge>
            )}
          </div>
          {!installed && !installEvent && (
            <p className="mt-2 text-sm text-muted">{isIos ? text.installIos : text.installManual}</p>
          )}
        </div>
      </div>
      {!installed && installEvent && (
        <Button
          type="button"
          variant="primary"
          size="md"
          arrow={false}
          magnetic={false}
          icon={<Download className="size-4" aria-hidden="true" />}
          onClick={() => void install()}
        >
          {text.installButton}
        </Button>
      )}
    </section>
  );
}

/* ------------------------------ Gym profile tab ------------------------------ */

interface GymProfileTabProps {
  text: SettingsText;
  draft: GymDraft;
  errors: GymErrors;
  onChange: <K extends keyof GymDraft>(key: K, value: GymDraft[K]) => void;
  logoUrl: string | null;
  logoPreview: string | null;
  logoError: string | null;
  removeLogo: boolean;
  onPickLogo: (file: File | null) => void;
  onRemoveLogo: () => void;
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
}

function GymProfileTab({
  text,
  draft,
  errors,
  onChange,
  logoUrl,
  logoPreview,
  logoError,
  removeLogo,
  onPickLogo,
  onRemoveLogo,
  dirty,
  saving,
  onSave,
}: GymProfileTabProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const shownLogo = removeLogo ? null : (logoPreview ?? logoUrl);
  const colorValue = HEX_COLOR.test(draft.accent_color) ? draft.accent_color.toLowerCase() : DEFAULT_ACCENT.toLowerCase();
  const ratio = contrastOnDark(draft.accent_color);
  const ratioText = Number.isFinite(ratio) ? ratio.toFixed(1) : '-';

  function handleFile(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0] ?? null;
    onPickLogo(file);
    event.target.value = '';
  }

  return (
    <Panel title={text.gymTitle} intro={text.gymIntro}>
      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <div className="flex flex-col gap-3">
          <Subheading>{text.logoTitle}</Subheading>
          <div className="flex h-44 items-center justify-center rounded-3xl border border-border/40 bg-near-black p-6">
            <Image
              src={shownLogo ?? LOGO_MARK_SRC}
              alt={draft.name}
              width={160}
              height={110}
              unoptimized
              className="max-h-28 w-auto object-contain"
            />
          </div>
          <p className="text-sm text-muted">{text.logoHint}</p>
          {logoPreview && !removeLogo && <p className="text-sm font-medium text-accent">{text.logoPending}</p>}
          {removeLogo && <p className="text-sm font-medium text-accent">{text.logoWillReset}</p>}
          {logoError && (
            <p role="alert" className="text-sm font-medium text-danger">
              {logoError}
            </p>
          )}
          <input suppressHydrationWarning
            ref={fileRef}
            type="file"
            accept={ACCEPTED_LOGOS.join(',')}
            className="sr-only"
            tabIndex={-1}
            aria-label={text.chooseLogo}
            onChange={handleFile}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              arrow={false}
              magnetic={false}
              icon={<ImagePlus className="size-4" aria-hidden="true" />}
              onClick={() => fileRef.current?.click()}
            >
              {logoUrl || logoPreview ? text.replaceLogo : text.chooseLogo}
            </Button>
            {(logoUrl || logoPreview) && !removeLogo && (
              <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} onClick={onRemoveLogo}>
                {text.removeLogo}
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label={text.gymName}
              required
              value={draft.name}
              error={errors.name}
              maxLength={100}
              onChange={(event) => onChange('name', event.target.value)}
              containerClassName="sm:col-span-2"
            />
            <Input
              label={text.tagline}
              value={draft.tagline}
              error={errors.tagline}
              maxLength={140}
              onChange={(event) => onChange('tagline', event.target.value)}
              containerClassName="sm:col-span-2"
            />
            <Input
              label={text.phone}
              type="tel"
              inputMode="tel"
              value={draft.phone}
              error={errors.phone}
              onChange={(event) => onChange('phone', event.target.value)}
            />
            <Input
              label={text.whatsapp}
              type="tel"
              inputMode="tel"
              value={draft.whatsapp}
              error={errors.whatsapp}
              onChange={(event) => onChange('whatsapp', event.target.value)}
            />
            <Input
              label={text.address}
              value={draft.address}
              error={errors.address}
              maxLength={200}
              onChange={(event) => onChange('address', event.target.value)}
              containerClassName="sm:col-span-2"
            />
            <Input
              label={text.city}
              value={draft.city}
              error={errors.city}
              maxLength={60}
              onChange={(event) => onChange('city', event.target.value)}
            />
            <Input
              label={text.facebook}
              type="url"
              inputMode="url"
              value={draft.facebook_url}
              error={errors.facebook_url}
              onChange={(event) => onChange('facebook_url', event.target.value)}
            />
            <Input
              label={text.mapLink}
              type="url"
              inputMode="url"
              value={draft.map_url}
              error={errors.map_url}
              onChange={(event) => onChange('map_url', event.target.value)}
              containerClassName="sm:col-span-2"
            />
          </div>

          <div className="flex flex-col gap-3">
            <Subheading>{text.accent}</Subheading>
            <div className="flex flex-wrap items-start gap-4">
              <input suppressHydrationWarning
                type="color"
                value={colorValue}
                aria-label={text.accent}
                onChange={(event) => onChange('accent_color', event.target.value.toUpperCase())}
                className="size-14 shrink-0 cursor-pointer rounded-input border border-border/60 bg-tile p-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
              <Input
                label={text.hexCode}
                value={draft.accent_color}
                error={errors.accent_color}
                maxLength={7}
                spellCheck={false}
                autoCapitalize="characters"
                onChange={(event) => onChange('accent_color', event.target.value.trim().toUpperCase())}
                containerClassName="w-44"
                className="font-mono"
              />
              <div className="flex flex-col gap-2 pt-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted">{text.previewLabel}</span>
                <span
                  className="inline-flex h-11 items-center rounded-full px-6 text-sm font-semibold"
                  style={{ backgroundColor: HEX_COLOR.test(draft.accent_color) ? draft.accent_color : DEFAULT_ACCENT, color: inkOn(draft.accent_color) }}
                >
                  {text.previewButton}
                </span>
                <span className="font-mono text-xs text-muted">{fill(text.contrast, { ratio: ratioText })}</span>
              </div>
            </div>
            <p className="text-sm text-muted">{text.accentHint}</p>
            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                arrow={false}
                magnetic={false}
                disabled={draft.accent_color.toUpperCase() === DEFAULT_ACCENT}
                onClick={() => onChange('accent_color', DEFAULT_ACCENT)}
              >
                {text.useDefaultAccent}
              </Button>
            </div>
          </div>

          <div className="flex justify-end">
            <Button type="button" variant="primary" size="md" loading={saving} disabled={!dirty || saving} onClick={onSave}>
              {text.saveProfile}
            </Button>
          </div>
        </div>
      </div>
    </Panel>
  );
}

/* ------------------------------ Rule tabs (one shared settings row) ------------------------------ */

interface RuleTabProps {
  text: SettingsText;
  draft: SettingsDraft;
  errors: SettingsErrors;
  setField: <K extends DraftKey>(key: K, value: SettingsDraft[K]) => void;
}

function NumberField({
  id,
  label,
  hint,
  field,
  draft,
  errors,
  setField,
  disabled,
}: {
  id: string;
  label: string;
  hint?: string;
  field: NumberKey;
  draft: SettingsDraft;
  errors: SettingsErrors;
  setField: RuleTabProps['setField'];
  disabled?: boolean;
}) {
  return (
    <Input
      id={id}
      label={label}
      type="number"
      inputMode="numeric"
      min={NUMBER_FIELDS[field].min}
      max={NUMBER_FIELDS[field].max}
      step={1}
      value={draft[field]}
      error={errors[field]}
      hint={hint}
      disabled={disabled}
      onChange={(event) => setField(field, event.target.value)}
      className="font-mono"
    />
  );
}

const DAY_LABELS: Record<WorkingDay, { short: string; long: string }> = {
  mon: { short: 'Mon', long: 'Monday' },
  tue: { short: 'Tue', long: 'Tuesday' },
  wed: { short: 'Wed', long: 'Wednesday' },
  thu: { short: 'Thu', long: 'Thursday' },
  fri: { short: 'Fri', long: 'Friday' },
  sat: { short: 'Sat', long: 'Saturday' },
  sun: { short: 'Sun', long: 'Sunday' },
};

/** "Mon - Sat" for a run of three or more days, otherwise the days separated by commas. */
function formatDays(days: readonly WorkingDay[]): string {
  const indexes = WEEKDAYS.flatMap((day, index) => (days.includes(day) ? [index] : []));
  if (indexes.length === 0) return '';
  if (indexes.length === WEEKDAYS.length) return 'Every day';

  const groups: number[][] = [];
  for (const index of indexes) {
    const group = groups[groups.length - 1];
    const previous = group?.[group.length - 1];
    if (group && previous !== undefined && index === previous + 1) group.push(index);
    else groups.push([index]);
  }

  return groups
    .map((group) => {
      const first = WEEKDAYS[group[0] ?? 0];
      const last = WEEKDAYS[group[group.length - 1] ?? 0];
      if (first === undefined || last === undefined) return '';
      return group.length >= 3
        ? `${DAY_LABELS[first].short} - ${DAY_LABELS[last].short}`
        : group.map((index) => DAY_LABELS[WEEKDAYS[index] ?? 'mon'].short).join(', ');
    })
    .join(', ');
}

/** The one-line opening hours, in the same style as the website, for example "Mon - Sat: 6:00 AM - 10:00 AM and 4:00 PM - 1:00 AM". */
function hoursSummary(draft: SettingsDraft): string | null {
  const days = formatDays(draft.working_days);
  const times = [draft.morning_start, draft.morning_end, draft.evening_start, draft.evening_end];
  if (days === '' || times.some((time) => hhmmToMinutes(time) === null)) return null;
  const [morningStart, morningEnd, eveningStart, eveningEnd] = times.map((time) => formatTime12h(time));
  return `${days}: ${morningStart} - ${morningEnd} and ${eveningStart} - ${eveningEnd}`;
}

function TimingsTab({ text, draft, errors, setField }: RuleTabProps) {
  const eveningCrossesMidnight = isTimeAfterMidnightClosing(draft.evening_start, draft.evening_end);
  const summary = hoursSummary(draft);
  const gapStart = hhmmToMinutes(draft.morning_end);
  const gapEnd = hhmmToMinutes(draft.evening_start);
  const showGap = gapStart !== null && gapEnd !== null && gapStart < gapEnd;

  function toggleDay(day: WorkingDay): void {
    const next = WEEKDAYS.filter((item) => (item === day ? !draft.working_days.includes(item) : draft.working_days.includes(item)));
    setField('working_days', next);
  }

  return (
    <Panel title={text.timingsTitle} intro={text.timingsIntro}>
      <div className="flex flex-col gap-1 rounded-3xl border border-accent/30 bg-tile p-4 sm:p-5">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted">{text.summaryLabel}</span>
        <p className="text-lg font-semibold tracking-display sm:text-xl">{summary ?? '-'}</p>
        {showGap && (
          <p className="text-sm text-muted">
            {fill(text.closedBetween, { from: formatTime12h(draft.morning_end), to: formatTime12h(draft.evening_start) })}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <Subheading>{text.sessionsHeading}</Subheading>
        <div className="grid gap-4 lg:grid-cols-2">
          <section aria-label={text.morningSession} className="flex flex-col gap-4 rounded-3xl border border-border/40 bg-tile p-4 sm:p-5">
            <h4 className="text-base font-semibold">{text.morningSession}</h4>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label={text.morningStart}
                type="time"
                value={draft.morning_start}
                error={errors.morning_start}
                onChange={(event) => setField('morning_start', event.target.value)}
                className="font-mono"
              />
              <Input
                label={text.morningEnd}
                type="time"
                value={draft.morning_end}
                error={errors.morning_end}
                onChange={(event) => setField('morning_end', event.target.value)}
                className="font-mono"
              />
            </div>
          </section>

          <section aria-label={text.eveningSession} className="flex flex-col gap-4 rounded-3xl border border-border/40 bg-tile p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-base font-semibold">{text.eveningSession}</h4>
              {eveningCrossesMidnight && (
                <Badge variant="info" size="sm">
                  {text.endsNextDay}
                </Badge>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label={text.eveningStart}
                type="time"
                value={draft.evening_start}
                error={errors.evening_start}
                onChange={(event) => setField('evening_start', event.target.value)}
                className="font-mono"
              />
              <Input
                label={text.eveningEnd}
                type="time"
                value={draft.evening_end}
                error={errors.evening_end}
                hint={eveningCrossesMidnight ? undefined : text.eveningEndHint}
                onChange={(event) => setField('evening_end', event.target.value)}
                className="font-mono"
              />
            </div>
          </section>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <Subheading>{text.workingDaysHeading}</Subheading>
        <div role="group" aria-label={text.workingDaysHeading} className="grid grid-cols-4 gap-2 sm:grid-cols-7">
          {WEEKDAYS.map((day) => {
            const on = draft.working_days.includes(day);
            return (
              <button suppressHydrationWarning
                key={day}
                type="button"
                aria-pressed={on}
                aria-label={DAY_LABELS[day].long}
                onClick={() => toggleDay(day)}
                className={cn(
                  'inline-flex h-11 items-center justify-center rounded-full border px-3 text-sm font-semibold',
                  'transition-[background-color,border-color,color] duration-300 ease-out-expo',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  on ? 'border-accent bg-accent text-accent-ink' : 'border-border/50 bg-tile text-white hover:border-accent',
                )}
              >
                {DAY_LABELS[day].short}
              </button>
            );
          })}
        </div>
        <p className="text-sm text-muted">{text.workingDaysHint}</p>
        {errors.working_days && (
          <p role="alert" className="text-sm font-medium text-danger">
            {errors.working_days}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <Subheading>{text.checkoutHeading}</Subheading>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Input
            label={t('settings.autoCheckoutTime')}
            type="time"
            value={draft.auto_checkout_time}
            error={errors.auto_checkout_time}
            hint={text.autoCheckoutHint}
            onChange={(event) => setField('auto_checkout_time', event.target.value)}
            className="font-mono"
          />
        </div>
      </div>
    </Panel>
  );
}

function AttendanceTab({ text, draft, errors, setField }: RuleTabProps) {
  return (
    <Panel title={text.attendanceTitle} intro={text.attendanceIntro}>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <ToggleRow
            id="allow-unpaid-entry"
            label={t('settings.allowUnpaidEntry')}
            hint={text.unpaidHint}
            checked={draft.allow_unpaid_entry}
            onChange={(next) => setField('allow_unpaid_entry', next)}
          />
          <ToggleRow
            id="two-scanner-mode"
            label={t('settings.twoScannerMode')}
            hint={text.twoScannerHint}
            checked={draft.two_scanner_mode}
            onChange={(next) => setField('two_scanner_mode', next)}
          />
        </div>
        <div>
          <NumberField
            id="double-scan-gap"
            label={t('settings.doubleScanGap')}
            hint={text.gapHint}
            field="double_scan_gap_minutes"
            draft={draft}
            errors={errors}
            setField={setField}
          />
        </div>
      </div>
    </Panel>
  );
}

function InactiveTab({
  text,
  draft,
  errors,
  setField,
  onAfterDaysChange,
}: RuleTabProps & { onAfterDaysChange: (value: string) => void }) {
  const enabled = draft.auto_inactive_enabled;

  const dayOptions = useMemo<SelectOption[]>(() => {
    const values: number[] = [...INACTIVE_AFTER_DAYS_OPTIONS];
    const current = wholeNumber(draft.inactive_after_days);
    if (Number.isFinite(current) && !values.includes(current)) values.push(current);
    return values.sort((a, b) => a - b).map((days) => ({ value: String(days), label: fill(text.daysSuffix, { count: days }) }));
  }, [draft.inactive_after_days, text.daysSuffix]);

  return (
    <Panel title={text.inactiveTitle} intro={text.inactiveIntro}>
      <ToggleRow
        id="auto-inactive-enabled"
        label={t('settings.autoInactiveEnabled')}
        checked={enabled}
        onChange={(next) => setField('auto_inactive_enabled', next)}
      />

      <div className={cn('flex flex-col gap-6 transition-opacity duration-300', !enabled && 'opacity-60')}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label={t('settings.inactiveAfterDays')}
            options={dayOptions}
            value={draft.inactive_after_days}
            error={errors.inactive_after_days}
            disabled={!enabled}
            onChange={(event) => onAfterDaysChange(event.target.value)}
          />
          <NumberField
            id="inactive-warning-days"
            label={t('settings.inactiveWarningDays')}
            hint={text.warningsHint}
            field="inactive_warning_days"
            draft={draft}
            errors={errors}
            setField={setField}
            disabled={!enabled}
          />
          <NumberField
            id="inactive-final-warning-days"
            label={t('settings.inactiveFinalWarningDays')}
            field="inactive_final_warning_days"
            draft={draft}
            errors={errors}
            setField={setField}
            disabled={!enabled}
          />
        </div>

        <div className="flex flex-col gap-3">
          <Subheading>{text.appliesTo}</Subheading>
          <div className="grid gap-4 md:grid-cols-2">
            <ToggleRow
              id="apply-to-gym"
              label={t('settings.applyToGym')}
              error={errors.apply_to_gym}
              checked={draft.apply_to_gym}
              disabled={!enabled}
              onChange={(next) => setField('apply_to_gym', next)}
            />
            <ToggleRow
              id="apply-to-karate"
              label={t('settings.applyToKarate')}
              checked={draft.apply_to_karate}
              disabled={!enabled}
              onChange={(next) => setField('apply_to_karate', next)}
            />
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <Subheading>{text.exemptions}</Subheading>
          <div className="grid gap-4 md:grid-cols-2">
            <ToggleRow
              id="exempt-paid-members"
              label={t('settings.exemptPaidMembers')}
              checked={draft.exempt_paid_members}
              disabled={!enabled}
              onChange={(next) => setField('exempt_paid_members', next)}
            />
            <ToggleRow
              id="reactivation-new-admission"
              label={t('settings.reactivationRequiresNewAdmission')}
              checked={draft.reactivation_requires_new_admission}
              disabled={!enabled}
              onChange={(next) => setField('reactivation_requires_new_admission', next)}
            />
          </div>
        </div>
      </div>
    </Panel>
  );
}

function NotificationsTab({ text, draft, errors, setField }: RuleTabProps) {
  const modes: ReadonlyArray<{ value: WhatsappMode; label: string; description: string }> = [
    { value: 'link', label: t('settings.whatsappLink'), description: text.linkDesc },
    { value: 'api', label: t('settings.whatsappApi'), description: text.apiDesc },
  ];

  return (
    <Panel title={text.notificationsTitle} intro={text.notificationsIntro}>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted">{t('settings.whatsappMode')}</legend>
        <div className="grid gap-4 md:grid-cols-2">
          {WHATSAPP_MODES.map((mode) => {
            const option = modes.find((item) => item.value === mode);
            if (!option) return null;
            const selected = draft.whatsapp_mode === mode;
            return (
              <label
                key={mode}
                className={cn(
                  'flex cursor-pointer flex-col gap-2 rounded-3xl border bg-tile p-5 transition-colors duration-300 ease-out-expo',
                  'focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent',
                  selected ? 'border-accent' : 'border-border/40 hover:border-border',
                )}
              >
                <span className="flex items-center justify-between gap-3">
                  <span className="text-base font-semibold">{option.label}</span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex size-5 items-center justify-center rounded-full border-2',
                      selected ? 'border-accent' : 'border-border/60',
                    )}
                  >
                    {selected && <span className="size-2.5 rounded-full bg-accent" />}
                  </span>
                </span>
                <input suppressHydrationWarning
                  type="radio"
                  name="whatsapp-mode"
                  value={mode}
                  checked={selected}
                  onChange={() => setField('whatsapp_mode', mode)}
                  className="sr-only"
                />
                <span className="text-sm text-muted">{option.description}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="flex flex-col gap-3">
        <Subheading>{text.feesSection}</Subheading>
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField
            id="fee-due-day"
            label={t('settings.feeDueDay')}
            hint={text.feeDueHint}
            field="fee_due_day"
            draft={draft}
            errors={errors}
            setField={setField}
          />
          <NumberField
            id="fee-reminder-days"
            label={t('settings.feeReminderDays')}
            hint={text.feeReminderHint}
            field="fee_reminder_days_before"
            draft={draft}
            errors={errors}
            setField={setField}
          />
        </div>
      </div>
    </Panel>
  );
}

/* ------------------------------ Packages tab ------------------------------ */

type PackageDialog =
  | { kind: 'none' }
  | { kind: 'form'; pkg: GymPackage | null }
  | { kind: 'delete'; pkg: GymPackage }
  | { kind: 'inUse'; pkg: GymPackage; count: number };

interface PackagesTabProps {
  text: SettingsText;
  gymId: string;
  userId: string;
  packages: GymPackage[];
  onPackagesChange: (next: GymPackage[]) => void;
}

function sectionLabel(type: MemberType): string {
  return type === 'gym' ? t('terms.gym') : t('terms.karate');
}

const TYPE_OPTIONS: SelectOption[] = MEMBER_TYPES.map((value) => ({ value, label: sectionLabel(value) }));

function PackagesTab({ text, gymId, userId, packages, onPackagesChange }: PackagesTabProps) {
  const [dialog, setDialog] = useState<PackageDialog>({ kind: 'none' });
  const [draft, setDraft] = useState<PackageDraft>(emptyPackageDraft);
  const [errors, setErrors] = useState<PackageErrors>({});
  const [busy, setBusy] = useState<boolean>(false);

  // Gym membership is billed monthly. Karate keeps every duration. A duration an older package already has stays selectable.
  const durationOptions = useMemo<SelectOption[]>(() => {
    const months: number[] = draft.type === 'gym' ? [1] : PACKAGE_DURATIONS.map((item) => item.months);
    const current = Number(draft.duration_months);
    if (Number.isInteger(current) && current > 0 && !months.includes(current)) months.push(current);
    return months.sort((a, b) => a - b).map((value) => ({ value: String(value), label: monthsLabel(value, text) }));
  }, [draft.duration_months, draft.type, text]);

  // What a new member pays first: one month plus the admission fee. Every later month is the monthly amount only.
  const priceValue = wholeNumber(draft.price);
  const admissionValue = wholeNumber(draft.admission_fee);
  const monthsValue = wholeNumber(draft.duration_months);
  const monthlyAmount =
    Number.isFinite(priceValue) && Number.isFinite(monthsValue) && monthsValue > 0 ? Math.round(priceValue / monthsValue) : null;
  const firstPayment = monthlyAmount !== null && Number.isFinite(admissionValue) ? monthlyAmount + admissionValue : null;

  function openForm(pkg: GymPackage | null): void {
    setDraft(pkg ? toPackageDraft(pkg) : emptyPackageDraft());
    setErrors({});
    setDialog({ kind: 'form', pkg });
  }

  function closeDialog(): void {
    if (!busy) setDialog({ kind: 'none' });
  }

  async function savePackage(): Promise<void> {
    if (dialog.kind !== 'form' || busy) return;

    const lines = draft.features
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '');

    const parsed = packageSchema.safeParse({
      name: draft.name,
      type: draft.type,
      duration_months: wholeNumber(draft.duration_months),
      price: wholeNumber(draft.price),
      admission_fee: wholeNumber(draft.admission_fee),
      features: lines,
      sort_order: wholeNumber(draft.sort_order),
      is_active: draft.is_active,
    });

    if (!parsed.success) {
      const next: PackageErrors = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '');
        if (key === 'name' && !next.name) next.name = text.pkgNameInvalid;
        if (key === 'duration_months' && !next.duration_months) next.duration_months = text.pkgDurationInvalid;
        if (key === 'price' && !next.price) next.price = text.pkgPriceInvalid;
        if (key === 'admission_fee' && !next.admission_fee) next.admission_fee = text.pkgAdmissionInvalid;
        if (key === 'features' && !next.features) next.features = text.pkgFeaturesInvalid;
        if (key === 'sort_order' && !next.sort_order) next.sort_order = text.pkgSortInvalid;
      }
      setErrors(next);
      toast.error(text.fixErrors);
      return;
    }

    setErrors({});
    setBusy(true);
    const supabase = createClient();
    const existing = dialog.pkg;

    const query = existing
      ? supabase.from('packages').update(parsed.data).eq('id', existing.id).eq('gym_id', gymId)
      : supabase.from('packages').insert({ ...parsed.data, gym_id: gymId });
    const { data, error } = await query.select('*').single();
    setBusy(false);

    if (error || !data) {
      toast.error(text.packageFailed);
      return;
    }

    const saved = data as GymPackage;
    onPackagesChange(sortPackages(existing ? packages.map((item) => (item.id === saved.id ? saved : item)) : [...packages, saved]));
    toast.success(existing ? text.packageUpdated : text.packageAdded);
    setDialog({ kind: 'none' });
    void writeAudit(
      gymId,
      userId,
      existing ? 'package.update' : 'package.create',
      'packages',
      saved.id,
      existing
        ? {
            name: existing.name,
            price: existing.price,
            admission_fee: existing.admission_fee ?? 0,
            duration_months: existing.duration_months,
            is_active: existing.is_active,
          }
        : null,
      {
        name: saved.name,
        price: saved.price,
        admission_fee: saved.admission_fee ?? 0,
        duration_months: saved.duration_months,
        is_active: saved.is_active,
      },
    );
  }

  async function askDelete(pkg: GymPackage): Promise<void> {
    if (busy) return;
    setBusy(true);
    const { count, error } = await createClient()
      .from('members')
      .select('id', { count: 'exact', head: true })
      .eq('gym_id', gymId)
      .eq('package_id', pkg.id);
    setBusy(false);

    if (error) {
      toast.error(text.deleteFailed);
      return;
    }
    setDialog(count && count > 0 ? { kind: 'inUse', pkg, count } : { kind: 'delete', pkg });
  }

  async function deletePackage(pkg: GymPackage): Promise<void> {
    if (busy) return;
    setBusy(true);
    const { error } = await createClient().from('packages').delete().eq('id', pkg.id).eq('gym_id', gymId);
    setBusy(false);

    if (error) {
      toast.error(text.deleteFailed);
      return;
    }
    onPackagesChange(packages.filter((item) => item.id !== pkg.id));
    toast.success(text.packageDeleted);
    setDialog({ kind: 'none' });
    void writeAudit(gymId, userId, 'package.delete', 'packages', pkg.id, { name: pkg.name, price: pkg.price }, null);
  }

  async function hidePackage(pkg: GymPackage): Promise<void> {
    if (busy) return;
    setBusy(true);
    const { data, error } = await createClient()
      .from('packages')
      .update({ is_active: false })
      .eq('id', pkg.id)
      .eq('gym_id', gymId)
      .select('*')
      .single();
    setBusy(false);

    if (error || !data) {
      toast.error(text.packageFailed);
      return;
    }
    const saved = data as GymPackage;
    onPackagesChange(packages.map((item) => (item.id === saved.id ? saved : item)));
    toast.success(text.packageHidden);
    setDialog({ kind: 'none' });
    void writeAudit(gymId, userId, 'package.hide', 'packages', pkg.id, { is_active: true }, { is_active: false });
  }

  const columns: TableColumn<GymPackage>[] = [
    {
      key: 'name',
      header: text.colPackage,
      primary: true,
      sortValue: (item) => item.name.toLowerCase(),
      cell: (item) => (
        <div className="min-w-0">
          <span className="font-semibold">{item.name}</span>
          {item.features.length > 0 && <p className="mt-0.5 line-clamp-1 text-sm text-muted">{item.features.join(' · ')}</p>}
        </div>
      ),
    },
    {
      key: 'type',
      header: text.colSection,
      sortValue: (item) => item.type,
      cell: (item) => (
        <Badge variant={item.type === 'karate' ? 'active' : 'info'} size="sm">
          {sectionLabel(item.type)}
        </Badge>
      ),
    },
    {
      key: 'duration',
      header: text.colDuration,
      sortValue: (item) => item.duration_months,
      cell: (item) => monthsLabel(item.duration_months, text),
    },
    {
      key: 'price',
      header: text.colPrice,
      align: 'end',
      mono: true,
      sortValue: (item) => item.price,
      cell: (item) => <span className="font-semibold">{formatPKR(item.price)}</span>,
    },
    {
      key: 'admission',
      header: text.colAdmission,
      align: 'end',
      mono: true,
      sortValue: (item) => item.admission_fee ?? 0,
      cell: (item) =>
        (item.admission_fee ?? 0) > 0 ? <span className="font-semibold">{formatPKR(item.admission_fee)}</span> : <span className="text-muted">-</span>,
    },
    {
      key: 'status',
      header: text.colStatus,
      sortValue: (item) => item.is_active,
      cell: (item) => (
        <Badge variant={item.is_active ? 'active' : 'frozen'} size="sm" dot>
          {item.is_active ? text.statusActive : text.statusHidden}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: text.colActions,
      align: 'end',
      mobileLabel: text.colActions,
      cell: (item) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            magnetic={false}
            icon={<Pencil className="size-4" aria-hidden="true" />}
            aria-label={`${t('actions.edit')} ${item.name}`}
            onClick={() => openForm(item)}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            magnetic={false}
            disabled={busy}
            icon={<Trash2 className="size-4" aria-hidden="true" />}
            aria-label={`${t('actions.delete')} ${item.name}`}
            onClick={() => void askDelete(item)}
          />
        </div>
      ),
    },
  ];

  const editing = dialog.kind === 'form' ? dialog.pkg : null;

  return (
    <Panel title={text.packagesTitle} intro={text.packagesIntro}>
      <div className="flex justify-end">
        <Button
          type="button"
          variant="primary"
          size="md"
          arrow={false}
          magnetic={false}
          icon={<Plus className="size-4" aria-hidden="true" />}
          onClick={() => openForm(null)}
        >
          {text.addPackage}
        </Button>
      </div>

      <p className="rounded-3xl border border-border/40 bg-tile p-4 text-sm text-muted">{text.packagesGymNote}</p>

      <Table
        columns={columns}
        rows={packages}
        getRowId={(item) => item.id}
        caption={text.packagesCaption}
        emptyTitle={text.packagesEmptyTitle}
        emptyHint={text.packagesEmptyHint}
        emptyAction={
          <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={() => openForm(null)}>
            {text.addPackage}
          </Button>
        }
      />

      <Modal
        open={dialog.kind === 'form'}
        onClose={closeDialog}
        title={editing ? text.editPackage : text.addPackage}
        size="md"
        footer={
          <div className="flex w-full flex-wrap justify-end gap-3">
            <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} disabled={busy} onClick={closeDialog}>
              {t('actions.cancel')}
            </Button>
            <Button type="button" variant="primary" size="md" arrow={false} magnetic={false} loading={busy} onClick={() => void savePackage()}>
              {t('actions.save')}
            </Button>
          </div>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label={text.pkgName}
            required
            value={draft.name}
            error={errors.name}
            maxLength={60}
            onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
            containerClassName="sm:col-span-2"
          />
          <Select
            label={text.pkgSection}
            options={TYPE_OPTIONS}
            value={draft.type}
            onChange={(event) => {
              const nextType: MemberType = event.target.value === 'karate' ? 'karate' : 'gym';
              setDraft((current) => ({
                ...current,
                type: nextType,
                duration_months: nextType === 'gym' ? '1' : current.duration_months,
                // A new package starts with the usual admission fee of its section; an edited one keeps its own.
                admission_fee: editing ? current.admission_fee : String(nextType === 'gym' ? GYM_PRICING.admissionFee : 0),
              }));
            }}
          />
          <Select
            label={text.pkgDuration}
            options={durationOptions}
            value={draft.duration_months}
            error={errors.duration_months}
            hint={draft.type === 'gym' ? text.pkgGymDurationHint : undefined}
            onChange={(event) => setDraft((current) => ({ ...current, duration_months: event.target.value }))}
          />
          <Input
            label={text.pkgPrice}
            required
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={draft.price}
            error={errors.price}
            onChange={(event) => setDraft((current) => ({ ...current, price: event.target.value }))}
            className="font-mono"
          />
          <Input
            label={text.pkgAdmission}
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={draft.admission_fee}
            error={errors.admission_fee}
            hint={text.pkgAdmissionHint}
            onChange={(event) => setDraft((current) => ({ ...current, admission_fee: event.target.value }))}
            className="font-mono"
          />
          {firstPayment !== null && monthlyAmount !== null && (
            <dl className="grid grid-cols-2 gap-3 rounded-3xl border border-border/40 bg-tile p-4 sm:col-span-2">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wider text-muted">{text.firstPayment}</dt>
                <dd className="mt-1 font-mono text-lg font-semibold text-accent">{formatPKR(firstPayment)}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wider text-muted">{text.laterMonths}</dt>
                <dd className="mt-1 font-mono text-lg font-semibold">{formatPKR(monthlyAmount)}</dd>
              </div>
            </dl>
          )}
          <Input
            label={text.pkgSort}
            type="number"
            inputMode="numeric"
            min={0}
            max={999}
            step={1}
            value={draft.sort_order}
            error={errors.sort_order}
            hint={text.pkgSortHint}
            onChange={(event) => setDraft((current) => ({ ...current, sort_order: event.target.value }))}
            className="font-mono"
          />
          <Textarea
            label={text.pkgFeatures}
            rows={4}
            value={draft.features}
            error={errors.features}
            hint={text.pkgFeaturesHint}
            onChange={(event) => setDraft((current) => ({ ...current, features: event.target.value }))}
            containerClassName="sm:col-span-2"
          />
          <div className="sm:col-span-2">
            <ToggleRow
              id="package-active"
              label={text.pkgActive}
              hint={text.pkgActiveHint}
              checked={draft.is_active}
              onChange={(next) => setDraft((current) => ({ ...current, is_active: next }))}
            />
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={dialog.kind === 'delete'}
        onClose={closeDialog}
        onConfirm={() => (dialog.kind === 'delete' ? deletePackage(dialog.pkg) : undefined)}
        title={dialog.kind === 'delete' ? fill(text.deleteTitle, { name: dialog.pkg.name }) : text.deleteConfirm}
        description={text.deleteText}
        confirmLabel={text.deleteConfirm}
        cancelLabel={t('actions.cancel')}
        destructive
        loading={busy}
      />

      <ConfirmModal
        open={dialog.kind === 'inUse'}
        onClose={closeDialog}
        onConfirm={() => (dialog.kind === 'inUse' ? hidePackage(dialog.pkg) : undefined)}
        title={text.inUseTitle}
        description={dialog.kind === 'inUse' ? fill(text.inUseText, { count: dialog.count, name: dialog.pkg.name }) : undefined}
        confirmLabel={text.hidePackage}
        cancelLabel={t('actions.cancel')}
        loading={busy}
      />
    </Panel>
  );
}

/* ------------------------------ Users tab ------------------------------ */

type UserDialog =
  | { kind: 'none' }
  | { kind: 'deactivate'; profile: Profile }
  | { kind: 'owner'; profile: Profile };

interface UsersTabProps {
  text: SettingsText;
  gymId: string;
  currentUserId: string;
  team: Profile[];
  onTeamChange: (next: Profile[]) => void;
}

function isRole(value: string): value is UserRole {
  return (ROLES as readonly string[]).includes(value);
}

function roleLabel(role: UserRole): string {
  return role === 'owner' ? t('terms.owner') : role === 'admin' ? t('terms.admin') : t('terms.trainer');
}

function UsersTab({ text, gymId, currentUserId, team, onTeamChange }: UsersTabProps) {
  const [dialog, setDialog] = useState<UserDialog>({ kind: 'none' });
  const [busyId, setBusyId] = useState<string | null>(null);

  async function updateProfile(target: Profile, patch: Partial<Pick<Profile, 'role' | 'is_active'>>, success: string): Promise<boolean> {
    if (busyId) return false;
    setBusyId(target.id);
    const { data, error } = await createClient()
      .from('profiles')
      .update(patch)
      .eq('id', target.id)
      .eq('gym_id', gymId)
      .select(PROFILE_COLUMNS)
      .single();
    setBusyId(null);

    if (error || !data) {
      toast.error(error?.code === '42501' || error?.code === 'PGRST116' ? text.userDenied : text.userFailed);
      return false;
    }

    const saved = data as Profile;
    onTeamChange(team.map((item) => (item.id === saved.id ? saved : item)));
    toast.success(success);
    void writeAudit(
      gymId,
      currentUserId,
      patch.role !== undefined ? 'user.role_change' : 'user.access_change',
      'profiles',
      target.id,
      { role: target.role, is_active: target.is_active },
      { role: saved.role, is_active: saved.is_active },
    );
    return true;
  }

  function changeRole(target: Profile, value: string): void {
    if (!isRole(value) || value === target.role) return;
    if (value === 'owner') {
      setDialog({ kind: 'owner', profile: target });
      return;
    }
    void updateProfile(target, { role: value }, text.roleChanged);
  }

  function changeAccess(target: Profile, next: boolean): void {
    if (!next) {
      setDialog({ kind: 'deactivate', profile: target });
      return;
    }
    void updateProfile(target, { is_active: true }, text.accessChanged);
  }

  const columns: TableColumn<Profile>[] = [
    {
      key: 'user',
      header: text.colUser,
      primary: true,
      sortValue: (item) => item.full_name.toLowerCase(),
      cell: (item) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{item.full_name}</span>
            {item.id === currentUserId && (
              <Badge variant="outline" size="sm">
                {text.you}
              </Badge>
            )}
          </div>
          {item.email && <p className="mt-0.5 truncate text-sm text-muted">{item.email}</p>}
        </div>
      ),
    },
    {
      key: 'phone',
      header: text.colPhone,
      mono: true,
      hideOnMobile: true,
      cell: (item) => <span className="text-muted">{item.phone ?? '-'}</span>,
    },
    {
      key: 'role',
      header: text.colRole,
      sortValue: (item) => item.role,
      cell: (item) => {
        const locked = item.id === currentUserId;
        return (
          <select suppressHydrationWarning
            value={item.role}
            disabled={locked || busyId === item.id}
            aria-label={fill(text.roleOf, { name: item.full_name })}
            title={locked ? text.selfLocked : undefined}
            onChange={(event) => changeRole(item, event.target.value)}
            className={cn(
              'h-10 cursor-pointer rounded-full border border-border/50 bg-tile px-4 text-sm font-semibold text-white',
              'transition-colors duration-300 hover:border-accent disabled:cursor-not-allowed disabled:opacity-60',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
              '[&_option]:bg-dark-gray [&_option]:text-white',
            )}
          >
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {roleLabel(role)}
              </option>
            ))}
          </select>
        );
      },
    },
    {
      key: 'access',
      header: text.colAccess,
      mobileLabel: text.colAccess,
      sortValue: (item) => item.is_active,
      cell: (item) => {
        const locked = item.id === currentUserId;
        return (
          <div className="flex items-center gap-3">
            <Switch
              id={`access-${item.id}`}
              checked={item.is_active}
              disabled={locked || busyId === item.id}
              label={fill(item.is_active ? text.switchOff : text.switchOn, { name: item.full_name })}
              onChange={(next) => changeAccess(item, next)}
            />
            <Badge variant={item.is_active ? 'active' : 'inactive'} size="sm">
              {item.is_active ? text.statusActive : t('status.member.inactive')}
            </Badge>
          </div>
        );
      },
    },
  ];

  return (
    <Panel title={text.usersTitle} intro={text.usersIntro}>
      <ul className="grid gap-3 md:grid-cols-3">
        {[text.roleOwnerDesc, text.roleAdminDesc, text.roleTrainerDesc].map((description) => (
          <li key={description} className="rounded-3xl border border-border/40 bg-tile p-4 text-sm text-muted">
            {description}
          </li>
        ))}
      </ul>

      <Table
        columns={columns}
        rows={team}
        getRowId={(item) => item.id}
        caption={text.usersCaption}
        emptyTitle={text.usersEmptyTitle}
        emptyHint={text.usersEmptyHint}
      />

      <p className="rounded-3xl border border-border/40 bg-tile p-4 text-sm text-muted">{text.addUserNote}</p>

      <ConfirmModal
        open={dialog.kind === 'deactivate'}
        onClose={() => setDialog({ kind: 'none' })}
        onConfirm={async () => {
          if (dialog.kind !== 'deactivate') return;
          const done = await updateProfile(dialog.profile, { is_active: false }, text.accessChanged);
          if (done) setDialog({ kind: 'none' });
        }}
        title={dialog.kind === 'deactivate' ? fill(text.deactivateTitle, { name: dialog.profile.full_name }) : text.deactivateConfirm}
        description={text.deactivateText}
        confirmLabel={text.deactivateConfirm}
        cancelLabel={t('actions.cancel')}
        destructive
        loading={busyId !== null}
      />

      <ConfirmModal
        open={dialog.kind === 'owner'}
        onClose={() => setDialog({ kind: 'none' })}
        onConfirm={async () => {
          if (dialog.kind !== 'owner') return;
          const done = await updateProfile(dialog.profile, { role: 'owner' }, text.roleChanged);
          if (done) setDialog({ kind: 'none' });
        }}
        title={dialog.kind === 'owner' ? fill(text.makeOwnerTitle, { name: dialog.profile.full_name }) : text.makeOwnerConfirm}
        description={text.makeOwnerText}
        confirmLabel={text.makeOwnerConfirm}
        cancelLabel={t('actions.cancel')}
        loading={busyId !== null}
      />
    </Panel>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function SettingsPage() {
  const router = useRouter();
  const { profile, role, loading: authLoading, refresh } = useAuth();
  const text = TEXT;
  /** Auth has finished but there is no profile: without this the page would show its skeleton forever. */
  const profileMissing = !authLoading && profile === null;

  const gymId = profile?.gym_id ?? null;
  const userId = profile?.id ?? null;
  const isOwner = role === 'owner';

  const [tab, setTab] = useState<TabKey>('gym');
  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadFailed, setLoadFailed] = useState<boolean>(false);

  const [settingsDraft, setSettingsDraft] = useState<SettingsDraft>(() => toDraft(DEFAULT_SETTINGS));
  const [settingsErrors, setSettingsErrors] = useState<SettingsErrors>({});
  const [savingSettings, setSavingSettings] = useState<boolean>(false);

  const [gymDraft, setGymDraft] = useState<GymDraft | null>(null);
  const [gymErrors, setGymErrors] = useState<GymErrors>({});
  const [savingGym, setSavingGym] = useState<boolean>(false);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [removeLogo, setRemoveLogo] = useState<boolean>(false);

  const requestRef = useRef<number>(0);
  const tabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({});

  const load = useCallback(async (): Promise<void> => {
    if (!gymId || !isOwner) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const next = await fetchPageData(gymId);
      if (requestId !== requestRef.current) return;
      setData(next);
      setSettingsDraft(toDraft(normalizeSettings(next.settings ?? DEFAULT_SETTINGS)));
      setGymDraft(toGymDraft(next.gym));
      setLoadFailed(false);
    } catch {
      if (requestId !== requestRef.current) return;
      setLoadFailed(true);
    }
    setLoading(false);
  }, [gymId, isOwner]);

  useEffect(() => {
    void load();
  }, [load]);

  // The temporary address of a chosen logo is released when it is replaced or the page closes.
  useEffect(() => {
    return () => {
      if (logoPreview) URL.revokeObjectURL(logoPreview);
    };
  }, [logoPreview]);

  const baseDraft = useMemo<SettingsDraft>(() => toDraft(normalizeSettings(data?.settings ?? DEFAULT_SETTINGS)), [data?.settings]);
  const settingsDirty = JSON.stringify(settingsDraft) !== JSON.stringify(baseDraft);

  const baseGymDraft = useMemo<GymDraft | null>(() => (data ? toGymDraft(data.gym) : null), [data]);
  const gymDirty =
    gymDraft !== null &&
    baseGymDraft !== null &&
    (JSON.stringify(gymDraft) !== JSON.stringify(baseGymDraft) || logoFile !== null || removeLogo);

  // Warn before closing the tab with unsaved changes.
  useEffect(() => {
    if (!settingsDirty && !gymDirty) return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [settingsDirty, gymDirty]);

  /* ----- Settings row ----- */

  const setField = useCallback(<K extends DraftKey>(key: K, value: SettingsDraft[K]): void => {
    setSettingsDraft((current) => ({ ...current, [key]: value }));
    setSettingsErrors((current) => (current[key] ? { ...current, [key]: undefined } : current));
  }, []);

  function changeAfterDays(value: string): void {
    const days = wholeNumber(value);
    const warning = wholeNumber(settingsDraft.inactive_warning_days);
    const final = wholeNumber(settingsDraft.inactive_final_warning_days);
    const valid = Number.isFinite(warning) && Number.isFinite(final) && warning < final && final < days;

    if (valid || !Number.isFinite(days)) {
      setField('inactive_after_days', value);
      return;
    }

    // The old warning days no longer fit: suggest warnings at two thirds and nine tenths of the new period.
    const nextWarning = Math.max(1, Math.round((days * 2) / 3));
    const nextFinal = Math.max(nextWarning + 1, Math.min(days - 1, Math.round(days * 0.9)));
    setSettingsDraft((current) => ({
      ...current,
      inactive_after_days: value,
      inactive_warning_days: String(nextWarning),
      inactive_final_warning_days: String(nextFinal),
    }));
    setSettingsErrors((current) => ({ ...current, inactive_after_days: undefined, inactive_warning_days: undefined, inactive_final_warning_days: undefined }));
    toast.message(fill(text.warningsAdjusted, { first: nextWarning, final: nextFinal }));
  }

  async function saveSettings(): Promise<void> {
    if (!gymId || !userId || !data || savingSettings) return;

    const parsed = parseSettingsDraft(settingsDraft, text);
    if (!parsed.ok) {
      setSettingsErrors(parsed.errors);
      const firstKey = (Object.keys(parsed.errors) as DraftKey[])[0];
      if (firstKey) setTab(FIELD_TAB[firstKey]);
      toast.error(text.fixErrors);
      return;
    }

    setSettingsErrors({});
    setSavingSettings(true);
    const { data: saved, error } = await createClient()
      .from('settings')
      .upsert({ gym_id: gymId, ...parsed.values }, { onConflict: 'gym_id' })
      .select('*')
      .single();
    setSavingSettings(false);

    if (error || !saved) {
      toast.error(error?.code === '42501' ? text.userDenied : text.saveFailed);
      return;
    }

    const next = saved as Settings;
    const previousValues = normalizeSettings(data.settings ?? DEFAULT_SETTINGS);
    const diff = settingsDiff(previousValues, parsed.values);
    setData({ ...data, settings: next });
    setSettingsDraft(toDraft(normalizeSettings(next)));
    toast.success(text.saved);
    if (Object.keys(diff.after).length > 0) {
      void writeAudit(gymId, userId, 'settings.update', 'settings', next.id, diff.before, diff.after);
    }
  }

  function discardSettings(): void {
    setSettingsDraft(baseDraft);
    setSettingsErrors({});
  }

  /* ----- Gym profile ----- */

  const setGymField = useCallback(<K extends keyof GymDraft>(key: K, value: GymDraft[K]): void => {
    setGymDraft((current) => (current ? { ...current, [key]: value } : current));
    setGymErrors((current) => (current[key] ? { ...current, [key]: undefined } : current));
  }, []);

  function pickLogo(file: File | null): void {
    if (!file) return;
    if (!(ACCEPTED_LOGOS as readonly string[]).includes(file.type)) {
      setLogoError(text.logoType);
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setLogoError(text.logoSize);
      return;
    }
    setLogoError(null);
    setRemoveLogo(false);
    setLogoFile(file);
    setLogoPreview(URL.createObjectURL(file));
  }

  function clearLogo(): void {
    setLogoFile(null);
    setLogoPreview(null);
    setLogoError(null);
    setRemoveLogo(true);
  }

  async function saveGym(): Promise<void> {
    if (!gymId || !userId || !data || !gymDraft || savingGym) return;

    const parsed = buildGymSchema(text).safeParse(gymDraft);
    if (!parsed.success) {
      const next: GymErrors = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '');
        if (isGymKey(key) && !next[key]) next[key] = issue.message;
      }
      setGymErrors(next);
      toast.error(text.fixErrors);
      return;
    }

    setGymErrors({});
    setSavingGym(true);
    const supabase = createClient();
    const previous = data.gym;
    let newPath: string | null = null;
    let logoUrl: string | null = removeLogo ? null : previous.logo_url;

    if (logoFile) {
      const extension = LOGO_EXTENSIONS[(logoFile.type as (typeof ACCEPTED_LOGOS)[number])] ?? 'png';
      newPath = `${gymId}/branding/logo-${Date.now()}.${extension}`;
      const upload = await supabase.storage
        .from(GYM_ASSETS_BUCKET)
        .upload(newPath, logoFile, { contentType: logoFile.type, cacheControl: '31536000', upsert: false });
      if (upload.error) {
        setSavingGym(false);
        setLogoError(text.logoUploadFailed);
        return;
      }
      logoUrl = supabase.storage.from(GYM_ASSETS_BUCKET).getPublicUrl(newPath).data.publicUrl;
    }

    const values = parsed.data;
    const { data: updated, error } = await supabase
      .from('gyms')
      .update({
        name: values.name,
        tagline: values.tagline === '' ? null : values.tagline,
        accent_color: values.accent_color.toUpperCase(),
        phone: values.phone === '' ? null : values.phone,
        whatsapp: values.whatsapp === '' ? null : values.whatsapp,
        address: values.address === '' ? null : values.address,
        city: values.city === '' ? null : values.city,
        facebook_url: values.facebook_url === '' ? null : values.facebook_url,
        map_url: values.map_url === '' ? null : values.map_url,
        logo_url: logoUrl,
      })
      .eq('id', gymId)
      .select(GYM_COLUMNS)
      .single();
    setSavingGym(false);

    if (error || !updated) {
      if (newPath) await removeGymImages([newPath]);
      toast.error(text.profileFailed);
      return;
    }

    const saved = updated as Gym;
    if (logoFile || removeLogo) {
      const oldPath = storagePathFromUrl(previous.logo_url, gymId);
      if (oldPath && oldPath !== newPath) await removeGymImages([oldPath]);
    }

    setData({ ...data, gym: saved });
    setGymDraft(toGymDraft(saved));
    setLogoFile(null);
    setLogoPreview(null);
    setRemoveLogo(false);
    toast.success(text.profileSaved);
    void writeAudit(
      gymId,
      userId,
      'gym.update',
      'gyms',
      gymId,
      { name: previous.name, accent_color: previous.accent_color, logo_url: previous.logo_url },
      { name: saved.name, accent_color: saved.accent_color, logo_url: saved.logo_url },
    );

    // The sidebar, navbar and theme read the gym on the server and in useAuth, so both are refreshed.
    await refresh();
    router.refresh();
  }

  /* ----- Tabs ----- */

  function focusTab(key: TabKey): void {
    setTab(key);
    tabRefs.current[key]?.focus();
  }

  function onTabKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    const index = TAB_ORDER.indexOf(tab);
    let nextIndex = index;

    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TAB_ORDER.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = TAB_ORDER.length - 1;
    else return;

    event.preventDefault();
    const nextTab = TAB_ORDER[nextIndex];
    if (nextTab) focusTab(nextTab);
  }

  /* ----- Render ----- */

  if (!authLoading && role && !isOwner) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-16 text-center">
        <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-tile text-accent">
          <Lock className="size-7" />
        </span>
        <h1 className="text-2xl font-semibold tracking-display">{text.ownerOnlyTitle}</h1>
        <p className="max-w-md text-muted">{text.ownerOnlyText}</p>
      </div>
    );
  }

  const isLoading = !profileMissing && (loading || authLoading || !gymId || !userId);
  const showRuleSaveBar = settingsDirty && (tab === 'timings' || tab === 'attendance' || tab === 'inactive' || tab === 'notifications');

  const ruleProps: RuleTabProps = { text, draft: settingsDraft, errors: settingsErrors, setField };

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('settings.title')}</h1>
        <p className="mt-2 max-w-2xl text-muted">{text.subtitle}</p>
      </header>

      <InstallCard title={t('settings.installApp')} text={text} />

      {profileMissing && <ErrorBanner message={text.loadError} onRetry={() => void refresh()} retryLabel={t('actions.retry')} />}
      {loadFailed && !isLoading && <ErrorBanner message={text.loadError} onRetry={() => void load()} retryLabel={t('actions.retry')} />}

      {isLoading && !loadFailed ? (
        <PageSkeleton />
      ) : data && gymDraft && gymId && userId ? (
        <>
          <div
            role="tablist"
            aria-label={text.tabListLabel}
            onKeyDown={onTabKeyDown}
            className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
          >
            {TAB_ORDER.map((key) => {
              const selected = tab === key;
              return (
                <button suppressHydrationWarning
                  key={key}
                  ref={(node) => {
                    tabRefs.current[key] = node;
                  }}
                  id={`settings-tab-${key}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`settings-panel-${key}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setTab(key)}
                  className={cn(
                    'inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-5 text-sm font-semibold',
                    'transition-[background-color,border-color,color] duration-300 ease-out-expo',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                    selected
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-border/50 bg-tile text-white hover:border-accent',
                  )}
                >
                  {TAB_ICONS[key]}
                  {text.tabs[key]}
                </button>
              );
            })}
          </div>

          <div role="tabpanel" id={`settings-panel-${tab}`} aria-labelledby={`settings-tab-${tab}`} tabIndex={-1} className="flex flex-col gap-6 outline-none">
            {tab === 'gym' && (
              <GymProfileTab
                text={text}
                draft={gymDraft}
                errors={gymErrors}
                onChange={setGymField}
                logoUrl={data.gym.logo_url}
                logoPreview={logoPreview}
                logoError={logoError}
                removeLogo={removeLogo}
                onPickLogo={pickLogo}
                onRemoveLogo={clearLogo}
                dirty={gymDirty}
                saving={savingGym}
                onSave={() => void saveGym()}
              />
            )}
            {tab === 'timings' && <TimingsTab {...ruleProps} />}
            {tab === 'packages' && (
              <PackagesTab
                text={text}
                gymId={gymId}
                userId={userId}
                packages={data.packages}
                onPackagesChange={(next) => setData((current) => (current ? { ...current, packages: next } : current))}
              />
            )}
            {tab === 'attendance' && <AttendanceTab {...ruleProps} />}
            {tab === 'inactive' && <InactiveTab {...ruleProps} onAfterDaysChange={changeAfterDays} />}
            {tab === 'users' && (
              <UsersTab
                text={text}
                gymId={gymId}
                currentUserId={userId}
                team={data.team}
                onTeamChange={(next) => setData((current) => (current ? { ...current, team: next } : current))}
              />
            )}
            {tab === 'notifications' && <NotificationsTab {...ruleProps} />}
          </div>

          {showRuleSaveBar && (
            <div
              role="region"
              aria-label={text.unsaved}
              className="sticky bottom-24 z-30 flex flex-col gap-3 rounded-3xl border border-accent/40 bg-soft-black p-4 shadow-[0_0_48px_-12px_rgb(var(--accent)/0.5)] sm:flex-row sm:items-center sm:justify-between lg:bottom-4"
            >
              <p className="text-sm font-semibold text-white">{text.unsaved}</p>
              <div className="flex flex-wrap gap-3">
                <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} disabled={savingSettings} onClick={discardSettings}>
                  {text.discard}
                </Button>
                <Button type="button" variant="primary" size="md" arrow={false} magnetic={false} loading={savingSettings} onClick={() => void saveSettings()}>
                  {text.saveChanges}
                </Button>
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
