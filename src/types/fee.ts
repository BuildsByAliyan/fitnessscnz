import { z } from 'zod';
import { FEE_STATUSES, PAYMENT_METHODS } from '@/constants/config';

export type FeeStatus = (typeof FEE_STATUSES)[number];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Status of one cell in the 12-month grid. "not_due" means no fee row exists for that month. */
export type FeeCellStatus = FeeStatus | 'not_due';

/**
 * One fee row: one member, one month, one year.
 * Money is integer PKR. Payable = amount - discount. Status is partial when 0 < paid_amount < payable.
 */
export interface FeeRow {
  id: string;
  gym_id: string;
  member_id: string;
  month: number; // 1-12
  year: number;
  amount: number;
  discount: number;
  paid_amount: number;
  status: FeeStatus;
  paid_date: string | null;
  method: PaymentMethod | null;
  receipt_no: string | null;
  received_by: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

type TwelveMonths<T> = [T, T, T, T, T, T, T, T, T, T, T, T];

/** One month cell of the grid shown on member profiles and the back of member cards. */
export interface FeeMonthCell {
  month: number; // 1-12
  year: number;
  status: FeeCellStatus;
  amount: number;
  discount: number;
  paid_amount: number;
  fee: FeeRow | null;
}

/** Twelve months (Jan to Dec) for one member and one year. */
export interface FeeGridYear {
  year: number;
  months: TwelveMonths<FeeMonthCell>;
}

/** Printable receipt data (one receipt can cover several months). */
export interface FeeReceipt {
  receipt_no: string;
  member_id: string;
  member_name: string;
  member_roll_no: string;
  items: Array<{
    month: number;
    year: number;
    amount: number;
    discount: number;
    paid_amount: number;
    /** Part of `amount` that is the one-time admission fee (first month only). Missing means 0. */
    admission_amount?: number;
  }>;
  total_amount: number;
  total_discount: number;
  total_paid: number;
  method: PaymentMethod;
  received_by_name: string | null;
  paid_at: string;
}

/**
 * One fee row to create for a new member (see buildNewMemberFeeRows in lib/fees.ts).
 * The database stores only `amount`; `admission_amount` tells receipts and forms how much of the first month
 * is the one-time admission fee (gym: amount 1000 = 800 monthly + 200 admission).
 */
export interface NewMemberFeeRow {
  month: number; // 1-12
  year: number;
  /** What the member owes for this month, admission included on the first row. */
  amount: number;
  /** Admission part of `amount`. 0 on every row except the first month. */
  admission_amount: number;
  /** True only for the join month. */
  is_first_month: boolean;
}

/* ------------------------------ Validation ------------------------------ */

const feeMonthSchema = z.object({
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2000).max(2100),
});

/** Input for receiving fees for one or more months. Amounts are whole PKR. */
export const receiveFeeSchema = z.object({
  member_id: z.guid('Choose a member'),
  months: z.array(feeMonthSchema).min(1, 'Select at least one month').max(12),
  amount: z.number().int('Amount must be a whole number').positive('Amount must be greater than 0'),
  discount: z.number().int('Discount must be a whole number').min(0),
  method: z.enum(PAYMENT_METHODS),
  note: z.string().trim().max(300).optional(),
});

export type ReceiveFeeInput = z.infer<typeof receiveFeeSchema>;

/** Input for waiving a fee row (owner/admin only, always audit logged). */
export const waiveFeeSchema = z.object({
  fee_id: z.guid(),
  reason: z.string().trim().min(3, 'Please give a reason').max(300),
});

export type WaiveFeeInput = z.infer<typeof waiveFeeSchema>;
