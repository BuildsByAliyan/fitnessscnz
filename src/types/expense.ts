import { z } from 'zod';
import { DEFAULT_SETTINGS, WEEKDAYS, WHATSAPP_MODES } from '@/constants/config';

/* ------------------------------ Expenses ------------------------------ */

export const EXPENSE_CATEGORIES = [
  'rent',
  'electricity',
  'salaries',
  'equipment',
  'repair',
  'cleaning',
  'internet',
  'marketing',
  'supplies',
  'other',
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS = {
  rent: 'Rent',
  electricity: 'Electricity',
  salaries: 'Salaries',
  equipment: 'Equipment',
  repair: 'Repair',
  cleaning: 'Cleaning',
  internet: 'Internet',
  marketing: 'Marketing',
  supplies: 'Supplies',
  other: 'Other',
} as const;

/** Which part of the business an expense belongs to. "general" is shared by gym and karate. */
export const EXPENSE_SECTIONS = ['gym', 'karate', 'general'] as const;

export type ExpenseSection = (typeof EXPENSE_SECTIONS)[number];

export const EXPENSE_SECTION_LABELS = {
  gym: 'Gym',
  karate: 'Karate',
  general: 'General',
} as const;

/** Money is integer PKR, `date` is "YYYY-MM-DD". Repair expenses are created from maintenance logs. */
export interface Expense {
  id: string;
  gym_id: string;
  category: ExpenseCategory;
  amount: number;
  date: string;
  note: string | null;
  section: ExpenseSection;
  maintenance_log_id: string | null;
  created_by: string | null;
  created_at: string;
}

/* ------------------------------ Profit ------------------------------ */

/**
 * One month of the profit report (all values integer PKR).
 * General expenses are kept separate; net_profit = income_total - expense_total.
 * profit_gym and profit_karate only include income and expenses of that section.
 */
export interface MonthlyProfit {
  year: number;
  month: number; // 1-12
  income_gym: number;
  income_karate: number;
  income_total: number;
  expense_gym: number;
  expense_karate: number;
  expense_general: number;
  expense_total: number;
  profit_gym: number;
  profit_karate: number;
  net_profit: number;
}

/* ------------------------------ Settings ------------------------------ */

export type WhatsappMode = (typeof WHATSAPP_MODES)[number];

export type WorkingDay = (typeof WEEKDAYS)[number];

/**
 * One settings row per gym. Times are 24 hour "HH:MM" in Asia/Karachi.
 * opening_time is the morning start and closing_time is the evening end. A closing time that is earlier
 * than the evening start (for example "01:00") means 1 AM of the NEXT day.
 */
export interface Settings {
  id: string;
  gym_id: string;
  gym_name: string | null;
  opening_time: string;
  closing_time: string;
  auto_checkout_time: string;
  /** Session times and working days. Optional until the settings page uses them (phase 36). */
  morning_start?: string;
  morning_end?: string;
  evening_start?: string;
  evening_end?: string;
  working_days?: readonly WorkingDay[];
  allow_unpaid_entry: boolean;
  double_scan_gap_minutes: number;
  two_scanner_mode: boolean;
  auto_inactive_enabled: boolean;
  inactive_after_days: number;
  inactive_warning_days: number;
  inactive_final_warning_days: number;
  apply_to_gym: boolean;
  apply_to_karate: boolean;
  exempt_paid_members: boolean;
  reactivation_requires_new_admission: boolean;
  fee_due_day: number;
  fee_reminder_days_before: number;
  whatsapp_mode: WhatsappMode;
  updated_at: string;
}

/* ------------------------------ Validation ------------------------------ */

const isoDate = z.iso.date('Use the format YYYY-MM-DD');
const timeField = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use the format HH:MM (24 hour)');

/** Input for adding or editing an expense. Amount is whole PKR. */
export const expenseSchema = z.object({
  category: z.enum(EXPENSE_CATEGORIES),
  amount: z.number().int('Amount must be a whole number').positive('Amount must be greater than 0'),
  date: isoDate,
  section: z.enum(EXPENSE_SECTIONS),
  note: z.string().trim().max(300).optional(),
});

export type ExpenseInput = z.infer<typeof expenseSchema>;

/**
 * Input for the Settings page. Warning days must come before the final warning, which comes before inactivity.
 * Times are NOT compared with each other: an evening session can end after midnight, so a closing time
 * is often smaller than the opening time on the clock.
 */
export const settingsSchema = z
  .object({
    gym_name: z.string().trim().min(2).max(100).optional(),
    opening_time: timeField,
    closing_time: timeField,
    auto_checkout_time: timeField,
    morning_start: timeField.default(DEFAULT_SETTINGS.morning_start),
    morning_end: timeField.default(DEFAULT_SETTINGS.morning_end),
    evening_start: timeField.default(DEFAULT_SETTINGS.evening_start),
    evening_end: timeField.default(DEFAULT_SETTINGS.evening_end),
    working_days: z
      .array(z.enum(WEEKDAYS))
      .min(1, 'Choose at least one working day')
      .default([...DEFAULT_SETTINGS.working_days]),
    allow_unpaid_entry: z.boolean(),
    double_scan_gap_minutes: z.number().int().min(0).max(60),
    two_scanner_mode: z.boolean(),
    auto_inactive_enabled: z.boolean(),
    inactive_after_days: z.number().int().min(7).max(365),
    inactive_warning_days: z.number().int().min(1).max(364),
    inactive_final_warning_days: z.number().int().min(1).max(364),
    apply_to_gym: z.boolean(),
    apply_to_karate: z.boolean(),
    exempt_paid_members: z.boolean(),
    reactivation_requires_new_admission: z.boolean(),
    fee_due_day: z.number().int().min(1).max(28),
    fee_reminder_days_before: z.number().int().min(0).max(15),
    whatsapp_mode: z.enum(WHATSAPP_MODES),
  })
  .refine(
    (value) =>
      value.inactive_warning_days < value.inactive_final_warning_days &&
      value.inactive_final_warning_days < value.inactive_after_days,
    {
      path: ['inactive_warning_days'],
      message: 'Warning days must be lower than the final warning, and both lower than the inactive days',
    },
  );

export type SettingsInput = z.infer<typeof settingsSchema>;
