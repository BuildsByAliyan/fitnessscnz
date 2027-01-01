import { MONTH_LABELS_LONG, MONTH_LABELS_SHORT } from '@/constants/config';
import { todayKarachi } from '@/lib/utils';
import type { FeeCellStatus, FeeGridYear, FeeMonthCell, FeeRow, NewMemberFeeRow } from '@/types/fee';
import type { MemberType, Package } from '@/types/member';

/*
 * Fee calculations. Pure functions: no database, no clock except where `asOf` / `today` defaults to today in
 * Asia/Karachi. Money is always whole PKR (integers). Payable for a month = amount - discount.
 */

type MonthCells = FeeGridYear['months'];

/* ------------------------------ Amounts ------------------------------ */

/** What the member has to pay for a fee row after the discount (never below 0). */
export function payableAmount(fee: Pick<FeeRow, 'amount' | 'discount'>): number {
  return Math.max(0, fee.amount - fee.discount);
}

/** What is still unpaid on a fee row. Waived rows owe nothing. */
export function feeBalance(fee: Pick<FeeRow, 'amount' | 'discount' | 'paid_amount' | 'status'>): number {
  if (fee.status === 'waived') return 0;
  return Math.max(0, payableAmount(fee) - fee.paid_amount);
}

/** True for rows that are unpaid or partly paid and still owe money. */
export function isOutstanding(fee: Pick<FeeRow, 'amount' | 'discount' | 'paid_amount' | 'status'>): boolean {
  return (fee.status === 'unpaid' || fee.status === 'partial') && feeBalance(fee) > 0;
}

export interface DiscountedAmount {
  amount: number;
  /** The discount actually applied (whole PKR, never more than the amount). */
  discount: number;
  payable: number;
}

/** Applies a fixed discount in PKR. Fractions are rounded down and the discount is kept between 0 and the amount. */
export function applyDiscount(amount: number, discount: number): DiscountedAmount {
  const safeAmount = Math.max(0, Math.round(amount));
  const safeDiscount = Math.min(safeAmount, Math.max(0, Math.floor(discount)));
  return { amount: safeAmount, discount: safeDiscount, payable: safeAmount - safeDiscount };
}

/** Turns a percentage (0-100) into a whole-PKR discount: discountFromPercent(800, 10) -> 80. */
export function discountFromPercent(amount: number, percent: number): number {
  const safePercent = Math.min(100, Math.max(0, percent));
  return Math.floor((Math.max(0, amount) * safePercent) / 100);
}

/* ------------------------------ Package amounts (fee model) ------------------------------ */

/** The package fields the fee model needs. `admission_fee` is missing on old data and then counts as 0. */
export type FeePackage = Pick<Package, 'price' | 'duration_months' | 'admission_fee'>;

/**
 * The normal fee for one month of a package: price / duration_months, whole PKR.
 * Gym Monthly: 800. Karate Monthly: 1500. The monthly cron uses this amount for every later month.
 */
export function monthlyAmount(pkg: Pick<Package, 'price' | 'duration_months'>): number {
  return Math.round(pkg.price / Math.max(1, pkg.duration_months));
}

/**
 * What a new member pays for the FIRST month: monthly amount plus the one-time admission fee.
 * Gym: 800 + 200 = 1000. Karate: 1500 + 5100 = 6600.
 */
export function firstMonthAmount(pkg: FeePackage): number {
  return monthlyAmount(pkg) + (pkg.admission_fee ?? 0);
}

/** The admission part of the first month (0 when the package has none). */
export function admissionAmount(pkg: Pick<Package, 'admission_fee'>): number {
  return Math.max(0, pkg.admission_fee ?? 0);
}

export interface NewMemberFeeOptions {
  /** How many monthly rows to create, starting with the join month. Default 1, between 1 and 12. */
  months?: number;
}

/**
 * Pure builder for the fee rows of a new member (member form and admission approval).
 * Row 1 is the join month and includes the admission fee; every later row is the normal monthly amount.
 * Rows are in month order. One shared helper keeps both API routes identical.
 *
 * buildNewMemberFeeRows({ price: 800, duration_months: 1, admission_fee: 200 }, '2026-11-12', { months: 2 })
 *   -> Nov 2026: 1000 (200 admission), Dec 2026: 800
 */
export function buildNewMemberFeeRows(
  pkg: FeePackage,
  joinDate: string,
  options: NewMemberFeeOptions = {},
): NewMemberFeeRow[] {
  const count = Math.min(12, Math.max(1, Math.trunc(options.months ?? 1)));
  const first = yearMonthOf(joinDate);
  const monthly = monthlyAmount(pkg);
  const admission = admissionAmount(pkg);

  return Array.from({ length: count }, (_, index) => {
    const total = first.year * 12 + (first.month - 1) + index;
    const isFirst = index === 0;
    return {
      month: (total % 12) + 1,
      year: Math.floor(total / 12),
      amount: isFirst ? monthly + admission : monthly,
      admission_amount: isFirst ? admission : 0,
      is_first_month: isFirst,
    };
  });
}

/* ------------------------------ 12-month grid ------------------------------ */

/** The status of one month: the fee row's status, or "not_due" when no row exists yet. */
export function monthStatus(fees: readonly FeeRow[], month: number, year: number): FeeCellStatus {
  const row = fees.find((fee) => fee.month === month && fee.year === year);
  return row ? row.status : 'not_due';
}

/**
 * Builds the January to December grid for one member and one year (profile page, back of the member card).
 * Pass the member's fee rows (any years); rows of other years are ignored.
 */
export function build12MonthGrid(fees: readonly FeeRow[], year: number): FeeGridYear {
  const byMonth = new Map<number, FeeRow>();
  for (const fee of fees) {
    if (fee.year === year) byMonth.set(fee.month, fee);
  }

  const months: FeeMonthCell[] = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const fee = byMonth.get(month) ?? null;
    return {
      month,
      year,
      status: fee ? fee.status : 'not_due',
      amount: fee?.amount ?? 0,
      discount: fee?.discount ?? 0,
      paid_amount: fee?.paid_amount ?? 0,
      fee,
    };
  });

  // Exactly 12 cells were built above, so the fixed-length tuple type is safe.
  return { year, months: months as MonthCells };
}

/** "JAN" ... "DEC" for month 1-12. Empty text for anything else. */
export function monthLabelShort(month: number): string {
  return MONTH_LABELS_SHORT[month - 1] ?? '';
}

/** "January" ... "December" for month 1-12. Empty text for anything else. */
export function monthLabelLong(month: number): string {
  return MONTH_LABELS_LONG[month - 1] ?? '';
}

/* ------------------------------ Dues ------------------------------ */

function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

/** Year and month of a "YYYY-MM-DD" day. */
function yearMonthOf(day: string): { year: number; month: number } {
  const [year, month] = day.split('-').map(Number);
  return { year: year ?? 0, month: month ?? 1 };
}

/**
 * Fee rows that are due: unpaid or partial, with a month that has started on or before `asOf` (default today).
 * Rows are sorted oldest first. Rows already created for a future month are not counted as due.
 */
export function dueMonths(fees: readonly FeeRow[], asOf: string = todayKarachi()): FeeRow[] {
  const current = yearMonthOf(asOf);
  const limit = monthIndex(current.year, current.month);

  return fees
    .filter((fee) => isOutstanding(fee) && monthIndex(fee.year, fee.month) <= limit)
    .sort((a, b) => monthIndex(a.year, a.month) - monthIndex(b.year, b.month));
}

/** Total PKR still owed over all due months (see dueMonths). */
export function outstandingAmount(fees: readonly FeeRow[], asOf: string = todayKarachi()): number {
  return dueMonths(fees, asOf).reduce((sum, fee) => sum + feeBalance(fee), 0);
}

/* ------------------------------ Package expiry ------------------------------ */

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Adds whole months to a "YYYY-MM-DD" day. The day is cut back at month end: 31 Jan + 1 month = 28 Feb. */
export function addMonthsToDay(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const total = (year ?? 0) * 12 + ((month ?? 1) - 1) + Math.trunc(months);
  const targetYear = Math.floor(total / 12);
  const targetMonth = (((total % 12) + 12) % 12) + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  return `${targetYear}-${pad(targetMonth)}-${pad(Math.min(date ?? 1, lastDay))}`;
}

/**
 * The new expiry date after a package is bought or renewed, as "YYYY-MM-DD".
 * A renewal before the old expiry continues from the old expiry, so no paid days are lost.
 * Otherwise it counts from `startDate` (default today in Asia/Karachi).
 */
export function nextExpiry(
  pkg: Pick<Package, 'duration_months'>,
  startDate: string = todayKarachi(),
  currentExpiry?: string | null,
): string {
  const base = currentExpiry && currentExpiry >= startDate ? currentExpiry : startDate;
  return addMonthsToDay(base, pkg.duration_months);
}

/* ------------------------------ Income ------------------------------ */

export interface MonthlyIncome {
  month: number; // 1-12
  /** Everything collected in the month. */
  total: number;
  /** Collected from gym members (needs the member type map). */
  gym: number;
  /** Collected from karate students (needs the member type map). */
  karate: number;
}

/**
 * Money collected per month of one year, counted on the day it was paid (paid_date).
 * Pass `typeByMemberId` to split gym and karate income; rows of unknown members still count in `total`.
 */
export function summariseIncomePerMonth(
  fees: readonly FeeRow[],
  year: number,
  typeByMemberId?: ReadonlyMap<string, MemberType>,
): MonthlyIncome[] {
  const result: MonthlyIncome[] = Array.from({ length: 12 }, (_, index) => ({
    month: index + 1,
    total: 0,
    gym: 0,
    karate: 0,
  }));

  for (const fee of fees) {
    if (!fee.paid_date || fee.paid_amount <= 0) continue;
    const paid = yearMonthOf(fee.paid_date);
    if (paid.year !== year) continue;

    const bucket = result[paid.month - 1];
    if (!bucket) continue;

    bucket.total += fee.paid_amount;
    const type = typeByMemberId?.get(fee.member_id);
    if (type === 'gym') bucket.gym += fee.paid_amount;
    if (type === 'karate') bucket.karate += fee.paid_amount;
  }

  return result;
}
