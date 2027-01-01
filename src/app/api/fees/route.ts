import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { addMonthsToDay, feeBalance, isOutstanding, monthLabelLong, monthlyAmount } from '@/lib/fees';
import { createClient, getCurrentProfile, type CurrentProfile } from '@/lib/supabase/server';
import { todayKarachi } from '@/lib/utils';
import { receiveFeeSchema, waiveFeeSchema, type FeeRow, type PaymentMethod } from '@/types/fee';
import type { MemberStatus, MemberType, UserRole } from '@/types/member';

/*
 * Fees API
 *   GET    /api/fees?scope=list     fee rows of one month (or one year) with month totals, tabs due / collected / all
 *   GET    /api/fees?scope=member   one member with the 12-month grid rows of a year (used by the receive-fees form)
 *   POST   /api/fees                receive fees for one or more months: receipt number, discount, expiry, reactivation
 *   PATCH  /api/fees                waive an unpaid or partly paid month
 * Owner and admin only (trainers never see fees). Every write is scoped to the gym of the logged-in user and written to audit_logs.
 * All money is whole PKR. The database stores one `amount` per month; the join-month row of a package with an admission fee
 * is the first-month row (gym: 1000 = 800 monthly + 200 admission), so every fee row and receipt item also carries
 * `admission_amount` (0 for all other months). Receipts show it as an 'Admission fee' line next to the 'Monthly fee' line.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FEE_COLUMNS =
  'id, gym_id, member_id, month, year, amount, discount, paid_amount, status, paid_date, method, receipt_no, received_by, note, created_at, updated_at';
const LIST_MEMBER_COLUMNS = 'id, roll_no, name, type, photo_url, phone, whatsapp, status, join_date, package:packages(admission_fee)';
const LIST_SELECT = `${FEE_COLUMNS}, members!inner(${LIST_MEMBER_COLUMNS})`;
const TOTALS_COLUMNS = 'status, amount, discount, paid_amount, month';

const STAFF_ROLES: readonly UserRole[] = ['owner', 'admin'];

/** Totals are read in chunks of this size (the database caps one response). */
const TOTALS_CHUNK = 1000;
const TOTALS_MAX_ROWS = 20_000;

/** Months paid in advance can reach at most this far into the future. */
const MAX_ADVANCE_MONTHS = 12;

/* ------------------------------ Response helpers ------------------------------ */

type FieldErrors = Record<string, string>;

function fail(status: number, error: string, fields?: FieldErrors): NextResponse {
  return NextResponse.json(fields ? { error, fields } : { error }, { status });
}

function validationFail(error: z.ZodError): NextResponse {
  const fields: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join('.');
    if (key && !(key in fields)) fields[key] = issue.message;
  }
  const first = error.issues[0]?.message ?? 'Please check the form and try again.';
  return fail(422, first, fields);
}

async function readJson(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

type AuthResult = { ok: true; current: CurrentProfile } | { ok: false; response: NextResponse };

/** 401 when nobody is logged in, 403 when the role is not allowed. */
async function requireRole(roles: readonly UserRole[]): Promise<AuthResult> {
  const current = await getCurrentProfile();
  if (!current) return { ok: false, response: fail(401, 'Please log in again.') };
  if (!roles.includes(current.role)) {
    return { ok: false, response: fail(403, 'You do not have permission to do this.') };
  }
  return { ok: true, current };
}

function dbFail(error: { code?: string; message: string }, fallback: string): NextResponse {
  if (error.code === '42501') return fail(403, 'You do not have permission to do this.');
  if (error.code === '23505') return fail(409, 'These fees were changed by someone else. Please reload and try again.');
  if (error.code === '23514' || error.code === '23000' || error.code === '22P02') {
    return fail(422, 'Some of the values are not allowed. Please check and try again.');
  }
  return fail(500, fallback);
}

type ServerClient = Awaited<ReturnType<typeof createClient>>;

/* ------------------------------ Small helpers ------------------------------ */

function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

/** Current year and month in Asia/Karachi. */
function currentYearMonth(): { year: number; month: number } {
  const [year, month] = todayKarachi().split('-').map(Number);
  return { year: year ?? 0, month: month ?? 1 };
}

/** Removes characters that have a meaning inside a PostgREST filter expression. */
function sanitizeSearch(raw: string | undefined): string {
  return (raw ?? '').replace(/[,()%*\\"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

function monthLabel(month: number, year: number): string {
  return `${monthLabelLong(month)} ${year}`;
}

/** The fee for one month of a package, in whole PKR. */
function monthlyRate(pkg: { price: number; duration_months: number } | null): number {
  if (!pkg || pkg.duration_months <= 0) return 0;
  return Math.max(0, monthlyAmount(pkg));
}

/**
 * The admission part of a fee row. Only the join-month row of a package with an admission fee has one, and it can never
 * be more than the row's amount. Every other month is 0, so later months show a plain 'Monthly fee' line.
 */
function admissionPart(
  row: { month: number; year: number; amount: number },
  joinDate: string | null | undefined,
  admissionFee: number | null | undefined,
): number {
  if (!joinDate || !admissionFee || admissionFee <= 0) return 0;
  const isJoinMonth = Number(joinDate.slice(0, 4)) === row.year && Number(joinDate.slice(5, 7)) === row.month;
  return isJoinMonth ? Math.min(Math.round(admissionFee), row.amount) : 0;
}

/** A Supabase one-to-one embed can arrive as an object or as a one-item array. */
function firstOf<T>(value: T | T[] | null | undefined): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

/**
 * Highest month (1-12) of `year` that counts as due: the month has started.
 * Past years: all 12. This year: up to the current month. Later years: none (0).
 */
function dueCutoffMonth(year: number): number {
  const now = currentYearMonth();
  if (year < now.year) return 12;
  if (year === now.year) return now.month;
  return 0;
}

async function writeAudit(
  supabase: ServerClient,
  current: CurrentProfile,
  entry: { action: string; table: 'fees' | 'members'; recordId: string; oldValue?: Record<string, unknown>; newValue?: Record<string, unknown> },
): Promise<void> {
  // A failed log entry must never undo a payment that is already saved.
  await supabase.from('audit_logs').insert({
    gym_id: current.gym_id,
    user_id: current.user.id,
    actor: 'user',
    action: entry.action,
    table_name: entry.table,
    record_id: entry.recordId,
    old_value: entry.oldValue ?? null,
    new_value: entry.newValue ?? null,
  });
}

/* ------------------------------ GET ------------------------------ */

const getQuerySchema = z.object({
  scope: z.enum(['list', 'member']).default('list'),
  // list scope
  status: z.enum(['due', 'collected', 'all']).default('due'),
  month: z.coerce.number().int().min(0).max(12).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  search: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  // member scope
  member: z.guid().optional(),
});

interface MonthTotals {
  /** Everything billed for the period after discounts (waived months are not billed). */
  billed: number;
  /** Money received for the period. */
  collected: number;
  /** Money still owed for months that have started. */
  due: number;
  rows_total: number;
  rows_paid: number;
  rows_due: number;
  rows_waived: number;
}

interface TotalsRow {
  status: FeeRow['status'];
  amount: number;
  discount: number;
  paid_amount: number;
  month: number;
}

async function loadTotals(
  supabase: ServerClient,
  gymId: string,
  year: number,
  month: number,
): Promise<{ ok: true; totals: MonthTotals } | { ok: false; message: string }> {
  const cutoff = dueCutoffMonth(year);
  const totals: MonthTotals = { billed: 0, collected: 0, due: 0, rows_total: 0, rows_paid: 0, rows_due: 0, rows_waived: 0 };

  for (let from = 0; from < TOTALS_MAX_ROWS; from += TOTALS_CHUNK) {
    let query = supabase.from('fees').select(TOTALS_COLUMNS).eq('gym_id', gymId).eq('year', year);
    if (month > 0) query = query.eq('month', month);
    const { data, error } = await query.order('id', { ascending: true }).range(from, from + TOTALS_CHUNK - 1);
    if (error) return { ok: false, message: error.message };

    const rows = (data ?? []) as unknown as TotalsRow[];
    for (const row of rows) {
      totals.rows_total += 1;
      totals.collected += row.paid_amount;
      if (row.status === 'waived') {
        totals.rows_waived += 1;
        continue;
      }
      totals.billed += Math.max(0, row.amount - row.discount);
      if (row.status === 'paid') totals.rows_paid += 1;
      if (row.month <= cutoff && isOutstanding(row)) {
        totals.due += feeBalance(row);
        totals.rows_due += 1;
      }
    }
    if (rows.length < TOTALS_CHUNK) break;
  }

  return { ok: true, totals };
}

interface MemberListRow {
  id: string;
  roll_no: string;
  name: string;
  type: MemberType;
  photo_url: string | null;
  phone: string;
  whatsapp: string | null;
  status: MemberStatus;
  join_date: string;
  package: { admission_fee: number } | Array<{ admission_fee: number }> | null;
}

type FeeListQueryRow = FeeRow & { members: MemberListRow | MemberListRow[] | null };

async function handleList(
  supabase: ServerClient,
  current: CurrentProfile,
  query: z.infer<typeof getQuerySchema>,
): Promise<NextResponse> {
  const now = currentYearMonth();
  const year = query.year ?? now.year;
  const month = query.month ?? now.month;

  const totalsResult = await loadTotals(supabase, current.gym_id, year, month);
  if (!totalsResult.ok) return fail(500, 'Could not load the fees. Please try again.');

  const from = (query.page - 1) * query.pageSize;
  const emptyPage = { rows: [], total: 0, page: query.page, pageSize: query.pageSize, year, month, totals: totalsResult.totals };

  // A month that has not started yet has nothing due.
  const cutoff = dueCutoffMonth(year);
  if (query.status === 'due' && cutoff === 0) return NextResponse.json(emptyPage);

  let list = supabase
    .from('fees')
    .select(LIST_SELECT, { count: 'exact' })
    .eq('gym_id', current.gym_id)
    .eq('year', year);

  if (month > 0) list = list.eq('month', month);
  if (query.status === 'due') list = list.in('status', ['unpaid', 'partial']).lte('month', cutoff);
  if (query.status === 'collected') list = list.gt('paid_amount', 0);

  const term = sanitizeSearch(query.search);
  if (term) {
    list = list.or(`name.ilike.%${term}%,roll_no.ilike.%${term}%,phone.ilike.%${term}%`, { referencedTable: 'members' });
  }

  const ordered =
    query.status === 'collected'
      ? list.order('paid_date', { ascending: false, nullsFirst: false }).order('updated_at', { ascending: false })
      : list.order('year', { ascending: true }).order('month', { ascending: true }).order('created_at', { ascending: true });

  const { data, count, error } = await ordered.range(from, from + query.pageSize - 1);
  if (error) return dbFail(error, 'Could not load the fees. Please try again.');

  const rows = ((data ?? []) as unknown as FeeListQueryRow[]).map((row) => {
    const { members, ...fee } = row;
    const joined = firstOf(members);
    const { package: memberPackage, join_date: joinDate, ...member } = joined ?? ({} as Partial<MemberListRow>);
    const admissionFee = firstOf(memberPackage)?.admission_fee ?? 0;
    return { ...fee, member: joined ? member : null, admission_amount: admissionPart(fee, joinDate, admissionFee) };
  });

  return NextResponse.json({
    rows,
    total: count ?? 0,
    page: query.page,
    pageSize: query.pageSize,
    year,
    month,
    totals: totalsResult.totals,
  });
}

interface MemberFeeInfo {
  id: string;
  roll_no: string;
  name: string;
  type: MemberType;
  photo_url: string | null;
  phone: string;
  status: MemberStatus;
  join_date: string;
  expiry_date: string | null;
  package: { id: string; name: string; price: number; duration_months: number; admission_fee: number } | null;
}

const MEMBER_FEE_SELECT =
  'id, roll_no, name, type, photo_url, phone, status, join_date, expiry_date, package:packages(id, name, price, duration_months, admission_fee)';

async function loadMemberFeeInfo(supabase: ServerClient, gymId: string, memberId: string): Promise<MemberFeeInfo | null> {
  const { data } = await supabase.from('members').select(MEMBER_FEE_SELECT).eq('id', memberId).eq('gym_id', gymId).maybeSingle();
  if (!data) return null;
  const row = data as unknown as Omit<MemberFeeInfo, 'package'> & { package: MemberFeeInfo['package'] | MemberFeeInfo['package'][] };
  const pkg = Array.isArray(row.package) ? (row.package[0] ?? null) : row.package;
  return { ...row, package: pkg };
}

async function handleMember(
  supabase: ServerClient,
  current: CurrentProfile,
  query: z.infer<typeof getQuerySchema>,
): Promise<NextResponse> {
  if (!query.member) return fail(422, 'Choose a member.', { member: 'Choose a member.' });

  const member = await loadMemberFeeInfo(supabase, current.gym_id, query.member);
  if (!member) return fail(404, 'Member not found.');

  const year = query.year ?? currentYearMonth().year;

  const [gridResult, yearsResult] = await Promise.all([
    supabase.from('fees').select(FEE_COLUMNS).eq('gym_id', current.gym_id).eq('member_id', member.id).eq('year', year).order('month'),
    supabase.from('fees').select('year').eq('gym_id', current.gym_id).eq('member_id', member.id),
  ]);
  if (gridResult.error) return dbFail(gridResult.error, 'Could not load the fees of this member.');
  if (yearsResult.error) return dbFail(yearsResult.error, 'Could not load the fees of this member.');

  const now = currentYearMonth();
  const years = new Set<number>([now.year, now.year + 1, year]);
  for (const row of (yearsResult.data ?? []) as unknown as Array<{ year: number }>) years.add(row.year);

  const admissionFee = member.package?.admission_fee ?? 0;
  const fees = ((gridResult.data ?? []) as unknown as FeeRow[]).map((fee) => ({
    ...fee,
    admission_amount: admissionPart(fee, member.join_date, admissionFee),
  }));

  return NextResponse.json({
    member,
    monthly_rate: monthlyRate(member.package),
    admission_fee: admissionFee,
    year,
    years: [...years].sort((a, b) => a - b),
    fees,
  });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireRole(STAFF_ROLES);
  if (!auth.ok) return auth.response;

  const parsed = getQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return validationFail(parsed.error);

  const supabase = await createClient();
  return parsed.data.scope === 'member'
    ? handleMember(supabase, auth.current, parsed.data)
    : handleList(supabase, auth.current, parsed.data);
}

/* ------------------------------ POST: receive fees ------------------------------ */

const MAX_MONEY = 10_000_000;

const receiveBodySchema = receiveFeeSchema.extend({
  /** Upper limits stop absurd numbers before any database work happens. */
  amount: z.number().int('Amount must be a whole number').positive('Amount must be greater than 0').max(MAX_MONEY, 'Amount is too large'),
  discount: z.number().int('Discount must be a whole number').min(0).max(MAX_MONEY, 'Discount is too large'),
  /** Also bring an inactive or expired member back to active (reactivation through the fees flow). */
  reactivate: z.boolean().optional(),
});

interface FeeLine {
  month: number;
  year: number;
  existing: FeeRow | null;
  /** Gross amount of the month. */
  amount: number;
  discountBefore: number;
  paidBefore: number;
  /** Still unpaid before this payment. */
  balance: number;
}

/**
 * Splits a discount over the months in proportion to what each month still owes.
 * Every month keeps at least 1 PKR to pay, so no month is left "paid" with zero money received.
 */
function splitDiscount(balances: readonly number[], discount: number): number[] {
  const gross = balances.reduce((sum, balance) => sum + balance, 0);
  if (discount <= 0 || gross <= 0) return balances.map(() => 0);

  const parts = balances.map((balance) => Math.floor((discount * balance) / gross));
  let rest = discount - parts.reduce((sum, part) => sum + part, 0);

  let progressed = true;
  while (rest > 0 && progressed) {
    progressed = false;
    for (let index = 0; index < parts.length && rest > 0; index += 1) {
      const room = (balances[index] ?? 0) - 1 - (parts[index] ?? 0);
      if (room > 0) {
        parts[index] = (parts[index] ?? 0) + 1;
        rest -= 1;
        progressed = true;
      }
    }
  }
  return parts;
}

interface PaymentRow {
  gym_id: string;
  member_id: string;
  month: number;
  year: number;
  amount: number;
  discount: number;
  paid_amount: number;
  method: PaymentMethod;
  receipt_no: string;
  received_by: string;
  paid_date: string;
  note: string | null;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await requireRole(STAFF_ROLES);
  if (!auth.ok) return auth.response;
  const { current } = auth;

  const body = await readJson(request);
  if (body === undefined) return fail(400, 'The request body must be valid JSON.');

  const parsed = receiveBodySchema.safeParse(body);
  if (!parsed.success) return validationFail(parsed.error);
  const input = parsed.data;

  const monthKeys = new Set(input.months.map((entry) => `${entry.year}-${entry.month}`));
  if (monthKeys.size !== input.months.length) {
    return fail(422, 'Each month can only be selected once.', { months: 'Each month can only be selected once.' });
  }

  const supabase = await createClient();
  const member = await loadMemberFeeInfo(supabase, current.gym_id, input.member_id);
  if (!member) return fail(404, 'Member not found.');
  if (member.status === 'left') return fail(409, 'This member has left the gym. Fees cannot be received.');

  // Fee rows that already exist for the chosen months.
  const years = [...new Set(input.months.map((entry) => entry.year))];
  const { data: existingData, error: existingError } = await supabase
    .from('fees')
    .select(FEE_COLUMNS)
    .eq('gym_id', current.gym_id)
    .eq('member_id', member.id)
    .in('year', years);
  if (existingError) return dbFail(existingError, 'Could not read the fees of this member. Please try again.');

  const existingRows = (existingData ?? []) as unknown as FeeRow[];
  const rate = monthlyRate(member.package);
  const now = currentYearMonth();
  const lines: FeeLine[] = [];

  for (const entry of input.months) {
    const label = monthLabel(entry.month, entry.year);
    const existing = existingRows.find((row) => row.month === entry.month && row.year === entry.year) ?? null;

    if (existing) {
      if (existing.status === 'paid') return fail(409, `${label} is already paid.`, { months: `${label} is already paid.` });
      if (existing.status === 'waived') return fail(409, `${label} was waived.`, { months: `${label} was waived.` });
      lines.push({
        month: entry.month,
        year: entry.year,
        existing,
        amount: existing.amount,
        discountBefore: existing.discount,
        paidBefore: existing.paid_amount,
        balance: feeBalance(existing),
      });
      continue;
    }

    // No row yet: the member pays this month in advance at the package rate.
    if (rate <= 0) {
      return fail(422, 'This member has no monthly fee. Choose a package for the member first.', {
        months: 'This member has no monthly fee. Choose a package for the member first.',
      });
    }
    if (monthIndex(entry.year, entry.month) > monthIndex(now.year, now.month) + MAX_ADVANCE_MONTHS) {
      return fail(422, `${label} is too far ahead.`, { months: `${label} is too far ahead.` });
    }
    lines.push({
      month: entry.month,
      year: entry.year,
      existing: null,
      amount: rate,
      discountBefore: 0,
      paidBefore: 0,
      balance: rate,
    });
  }

  lines.sort((a, b) => monthIndex(a.year, a.month) - monthIndex(b.year, b.month));

  const gross = lines.reduce((sum, line) => sum + line.balance, 0);
  if (gross <= 0) return fail(409, 'Nothing is due for the selected months.', { months: 'Nothing is due for the selected months.' });

  if (input.discount > 0 && input.amount + input.discount < gross) {
    const message = 'A discount can only be given when the selected months are paid in full.';
    return fail(422, message, { discount: message });
  }
  if (input.discount > 0 && gross - input.discount < lines.length) {
    return fail(422, 'The discount is too large for the selected months.', { discount: 'The discount is too large for the selected months.' });
  }
  if (input.amount + input.discount > gross) {
    const message = `The amount is more than what is due (Rs ${gross - input.discount}).`;
    return fail(422, message, { amount: message });
  }

  // Allocation: the discount is split first, then the money is applied from the oldest month.
  const discounts = splitDiscount(lines.map((line) => line.balance), input.discount);
  let remaining = input.amount;
  const today = todayKarachi();

  const receiptResult = await supabase.rpc('next_receipt_no', { p_gym_id: current.gym_id });
  if (receiptResult.error || typeof receiptResult.data !== 'string') {
    return dbFail(receiptResult.error ?? { message: 'no receipt number' }, 'Could not create a receipt number. Please try again.');
  }
  const receiptNo = receiptResult.data;

  const payments: PaymentRow[] = [];
  const touched: Array<{ line: FeeLine; paid: number; discount: number }> = [];

  lines.forEach((line, index) => {
    const lineDiscount = discounts[index] ?? 0;
    const pay = Math.min(remaining, line.balance - lineDiscount);
    if (pay <= 0) return;
    remaining -= pay;
    touched.push({ line, paid: pay, discount: lineDiscount });
    payments.push({
      gym_id: current.gym_id,
      member_id: member.id,
      month: line.month,
      year: line.year,
      amount: line.amount,
      discount: line.discountBefore + lineDiscount,
      paid_amount: line.paidBefore + pay,
      method: input.method,
      receipt_no: receiptNo,
      received_by: current.user.id,
      paid_date: today,
      note: input.note?.trim() ? input.note.trim() : (line.existing?.note ?? null),
    });
  });

  if (payments.length === 0) return fail(422, 'Enter an amount to receive.', { amount: 'Enter an amount to receive.' });

  // One statement, so either every month is saved or none.
  const { data: savedData, error: saveError } = await supabase
    .from('fees')
    .upsert(payments, { onConflict: 'member_id,month,year' })
    .select(FEE_COLUMNS);
  if (saveError) return dbFail(saveError, 'Could not save the payment. Please try again.');

  const saved = (savedData ?? []) as unknown as FeeRow[];
  const paidInFull = saved.filter((row) => row.status === 'paid');

  // Membership expiry: paying a month extends the membership to the end of that month's period.
  let expiry = member.expiry_date;
  const joinIndex = monthIndex(Number(member.join_date.slice(0, 4)), Number(member.join_date.slice(5, 7)));
  for (const row of paidInFull) {
    const periods = monthIndex(row.year, row.month) - joinIndex + 1;
    if (periods < 1) continue;
    const coverageEnd = addMonthsToDay(member.join_date, periods);
    if (!expiry || coverageEnd > expiry) expiry = coverageEnd;
  }

  const reactivating = input.reactivate === true && (member.status === 'inactive' || member.status === 'expired');
  if (reactivating && (!expiry || expiry < today)) {
    expiry = addMonthsToDay(today, Math.max(1, paidInFull.length));
  }

  const memberPatch: Record<string, string | null> = {};
  if (expiry && expiry !== member.expiry_date) memberPatch.expiry_date = expiry;
  if (reactivating) {
    memberPatch.status = 'active';
    memberPatch.inactive_since = null;
    memberPatch.inactive_reason = null;
  }

  let warning: string | undefined;
  if (Object.keys(memberPatch).length > 0) {
    const { error: memberError } = await supabase.from('members').update(memberPatch).eq('id', member.id).eq('gym_id', current.gym_id);
    if (memberError) {
      warning = 'The fees are saved, but the membership could not be updated. Please check the member profile.';
    }
  }

  const firstId = saved[0]?.id ?? member.id;
  await writeAudit(supabase, current, {
    action: 'fees_received',
    table: 'fees',
    recordId: firstId,
    newValue: {
      receipt_no: receiptNo,
      member_id: member.id,
      method: input.method,
      amount: input.amount,
      discount: input.discount,
      months: touched.map((entry) => ({ month: entry.line.month, year: entry.line.year, paid: entry.paid, discount: entry.discount })),
    },
  });
  if (reactivating && !warning) {
    await writeAudit(supabase, current, {
      action: 'member_reactivated',
      table: 'members',
      recordId: member.id,
      oldValue: { status: member.status, expiry_date: member.expiry_date },
      newValue: { status: 'active', expiry_date: expiry, via: 'fees', receipt_no: receiptNo },
    });
  }

  return NextResponse.json(
    {
      receipt_no: receiptNo,
      member_id: member.id,
      member_name: member.name,
      total_paid: input.amount,
      total_discount: input.discount,
      balance_left: gross - input.discount - input.amount,
      months: touched.map((entry) => ({ month: entry.line.month, year: entry.line.year })),
      // What each month of this receipt is made of, so the receipt can print 'Admission fee' and 'Monthly fee' lines.
      items: touched.map((entry) => {
        const admission = admissionPart(entry.line, member.join_date, member.package?.admission_fee);
        return {
          month: entry.line.month,
          year: entry.line.year,
          amount: entry.line.amount,
          discount: entry.line.discountBefore + entry.discount,
          paid_amount: entry.paid,
          admission_amount: admission,
          monthly_amount: entry.line.amount - admission,
        };
      }),
      reactivated: reactivating && !warning,
      expiry_date: expiry,
      ...(warning ? { warning } : {}),
    },
    { status: 201 },
  );
}

/* ------------------------------ PATCH: waive ------------------------------ */

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const auth = await requireRole(STAFF_ROLES);
  if (!auth.ok) return auth.response;
  const { current } = auth;

  const body = await readJson(request);
  if (body === undefined) return fail(400, 'The request body must be valid JSON.');

  const parsed = waiveFeeSchema.safeParse(body);
  if (!parsed.success) return validationFail(parsed.error);
  const input = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('fees')
    .select(FEE_COLUMNS)
    .eq('id', input.fee_id)
    .eq('gym_id', current.gym_id)
    .maybeSingle();
  if (error) return dbFail(error, 'Could not read the fee. Please try again.');
  if (!data) return fail(404, 'Fee not found.');

  const fee = data as unknown as FeeRow;
  if (fee.status === 'waived') return fail(409, 'This fee is already waived.');
  if (fee.status === 'paid') return fail(409, 'A paid fee cannot be waived.');

  const reason = input.reason.trim();
  const note = fee.note ? `${fee.note}\nWaived: ${reason}` : `Waived: ${reason}`;

  const { data: updated, error: updateError } = await supabase
    .from('fees')
    .update({ status: 'waived', note })
    .eq('id', fee.id)
    .eq('gym_id', current.gym_id)
    .select(FEE_COLUMNS)
    .maybeSingle();
  if (updateError) return dbFail(updateError, 'Could not waive the fee. Please try again.');
  if (!updated) return fail(403, 'You do not have permission to change this fee.');

  await writeAudit(supabase, current, {
    action: 'fee_waived',
    table: 'fees',
    recordId: fee.id,
    oldValue: { status: fee.status, paid_amount: fee.paid_amount, balance: feeBalance(fee) },
    newValue: { status: 'waived', reason, month: fee.month, year: fee.year, member_id: fee.member_id },
  });

  return NextResponse.json({ fee: updated as unknown as FeeRow });
}
