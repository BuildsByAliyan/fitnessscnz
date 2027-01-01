import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { BELT_KEYS, GENDERS, GYM_ALLOWED_GENDERS, MEMBER_STATUSES, MEMBER_TYPES } from '@/constants/config';
import { buildNewMemberFeeRows, monthlyAmount, nextExpiry } from '@/lib/fees';
import { createAdminClient, createClient, getCurrentProfile, type CurrentProfile } from '@/lib/supabase/server';
import { daysBetween, normalizePkPhone, todayKarachi } from '@/lib/utils';
import { newMemberSchema, type Member, type MemberWithRelations, type Package, type UserRole } from '@/types/member';

/*
 * Members API
 *   GET    /api/members   list with search, filters and pagination (owner, admin; trainers only see their own batches)
 *   POST   /api/members   create a member, assign the roll number, create the first fee row (owner, admin).
 *                         The first month is the monthly fee plus the admission fee (gym: 800 + 200 = 1000); the monthly
 *                         cron adds every later month at the normal monthly fee only.
 *   PATCH  /api/members   edit, change status, reactivate or set the auto-inactive exemption (owner, admin)
 * The gym is for men only: a gym member is always male, karate members can be male or female.
 * Members are never deleted. Every write is scoped to the gym of the logged-in user and written to audit_logs.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MEMBER_COLUMNS =
  'id, gym_id, roll_no, type, name, guardian_name, phone, whatsapp, cnic, address, dob, gender, emergency_contact_name, emergency_contact_phone, medical_note, photo_url, package_id, batch_id, belt, join_date, expiry_date, status, last_attendance_date, inactive_since, inactive_reason, auto_inactive_exempt, notes, created_at, updated_at';
const MEMBER_SELECT = `${MEMBER_COLUMNS}, package:packages(*), batch:batches(*)`;
const MEMBER_SELECT_FEES_DUE = `${MEMBER_SELECT}, fees!inner(status)`;

const STAFF_ROLES: readonly UserRole[] = ['owner', 'admin'];
const ALL_ROLES: readonly UserRole[] = ['owner', 'admin', 'trainer'];

/** A join date further than this many days in the future is almost certainly a typing mistake. */
const MAX_FUTURE_JOIN_DAYS = 31;

/** A date of birth older than this (about 100 years) is a typing mistake. */
const MAX_AGE_DAYS = 100 * 366;

/* ------------------------------ Response helpers ------------------------------ */

type FieldErrors = Record<string, string>;

function fail(status: number, error: string, fields?: FieldErrors): NextResponse {
  return NextResponse.json(fields ? { error, fields } : { error }, { status });
}

/** First readable message plus a map of field -> message from a zod error. */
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

/** Checks the session and the role. 401 when nobody is logged in, 403 when the role is not allowed. */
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
  if (error.code === '23505') return fail(409, 'A member with these details already exists. Please try again.');
  if (error.code === '23514' || error.code === '23000' || error.code === '22P02') {
    return fail(422, 'Some of the values are not allowed. Please check and try again.');
  }
  return fail(500, fallback);
}

/* ------------------------------ Value helpers ------------------------------ */

/** Empty text becomes null so the database never stores "". */
function emptyToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Phone numbers are stored in the local style the rest of the app uses:
 * mobile "0300-1234567", landline "02135123456". Returns null when the number is not valid.
 */
function toStoredPhone(raw: string | null | undefined): string | null {
  const normalised = normalizePkPhone(raw);
  if (!normalised) return null;
  const national = normalised.slice(3);
  return /^3\d{9}$/.test(national) ? `0${national.slice(0, 3)}-${national.slice(3)}` : `0${national}`;
}

function toOptionalStoredPhone(raw: string | null | undefined): string | null {
  return emptyToNull(raw) ? toStoredPhone(raw) : null;
}

/** What may follow the gym folder in a photo address: letters, digits, dot, dash, underscore and one slash between parts. */
const PHOTO_PATH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;

/**
 * Only photos uploaded to this gym's folder in the member-photos bucket are accepted.
 * The rest of the address must be a plain file path: no "..", no query, no encoded characters, so a crafted address
 * can never point into another gym's folder.
 */
function isGymPhotoUrl(url: string, gymId: string): boolean {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) return false;
  const prefix = `${base.replace(/\/+$/, '')}/storage/v1/object/public/member-photos/${gymId}/`;
  if (!url.startsWith(prefix)) return false;
  const rest = url.slice(prefix.length);
  return PHOTO_PATH_PATTERN.test(rest) && !rest.includes('..') && !rest.includes('//');
}

type NewFeeInsert = { gym_id: string; member_id: string; month: number; year: number; amount: number; status: 'unpaid' };

/**
 * Fee rows of a new member, from the shared helper in lib/fees.ts (the admission API uses the same one).
 * The first row is the join month and includes the one-time admission fee; every later row is the monthly fee.
 */
function buildFeeRows(gymId: string, memberId: string, pkg: Pick<Package, 'price' | 'duration_months' | 'admission_fee'>, joinDate: string): NewFeeInsert[] {
  const months = Math.min(12, Math.max(1, Math.trunc(pkg.duration_months)));
  return buildNewMemberFeeRows(pkg, joinDate, { months })
    .filter((row) => row.amount > 0)
    .map((row) => ({ gym_id: gymId, member_id: memberId, month: row.month, year: row.year, amount: row.amount, status: 'unpaid' as const }));
}

type PackageLookup = Pick<Package, 'id' | 'type' | 'duration_months' | 'price' | 'admission_fee' | 'is_active'>;

async function findPackage(
  supabase: Awaited<ReturnType<typeof createClient>>,
  gymId: string,
  packageId: string,
): Promise<PackageLookup | null> {
  const { data } = await supabase
    .from('packages')
    .select('id, type, duration_months, price, admission_fee, is_active')
    .eq('id', packageId)
    .eq('gym_id', gymId)
    .maybeSingle();
  return (data as PackageLookup | null) ?? null;
}

async function batchProblem(
  supabase: Awaited<ReturnType<typeof createClient>>,
  gymId: string,
  batchId: string,
  memberType: Member['type'],
): Promise<string | null> {
  const { data } = await supabase
    .from('batches')
    .select('id, type, is_active')
    .eq('id', batchId)
    .eq('gym_id', gymId)
    .maybeSingle();
  const batch = data as { id: string; type: Member['type']; is_active: boolean } | null;
  if (!batch || !batch.is_active) return 'Choose an active batch.';
  if (batch.type !== memberType) return `This batch is for ${batch.type} members.`;
  return null;
}

/** Best effort: the change is already saved, so a failed log entry must not undo it. */
async function writeAudit(
  supabase: Awaited<ReturnType<typeof createClient>>,
  current: CurrentProfile,
  entry: { action: string; recordId: string; oldValue?: Record<string, unknown>; newValue?: Record<string, unknown> },
): Promise<void> {
  await supabase.from('audit_logs').insert({
    gym_id: current.gym_id,
    user_id: current.user.id,
    actor: 'user',
    action: entry.action,
    table_name: 'members',
    record_id: entry.recordId,
    old_value: entry.oldValue ?? null,
    new_value: entry.newValue ?? null,
  });
}

/* ------------------------------ GET: list ------------------------------ */

const listQuerySchema = z.object({
  search: z.string().trim().max(60).optional(),
  type: z.union([z.enum(MEMBER_TYPES), z.literal('all')]).default('all'),
  status: z.union([z.enum(MEMBER_STATUSES), z.literal('all')]).default('all'),
  feesDue: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((value) => value === 'true' || value === '1'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/** Removes characters that have a meaning inside a PostgREST filter expression. */
function sanitizeSearch(raw: string): string {
  return raw.replace(/[,()%*\\"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireRole(ALL_ROLES);
  if (!auth.ok) return auth.response;
  const { current } = auth;

  const parsed = listQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return validationFail(parsed.error);
  const { search, type, status, feesDue, page, pageSize } = parsed.data;

  // The fees filter reads money data, which trainers never see.
  if (feesDue && !STAFF_ROLES.includes(current.role)) return fail(403, 'You do not have permission to do this.');

  // Row Level Security applies here: a trainer only receives members of their own batches.
  const supabase = await createClient();
  let query = supabase
    .from('members')
    .select(feesDue ? MEMBER_SELECT_FEES_DUE : MEMBER_SELECT, { count: 'exact' })
    .eq('gym_id', current.gym_id);

  if (type !== 'all') query = query.eq('type', type);
  if (status !== 'all') query = query.eq('status', status);
  if (feesDue) query = query.in('fees.status', ['unpaid', 'partial']);

  const term = sanitizeSearch(search ?? '');
  if (term) query = query.or(`name.ilike.%${term}%,roll_no.ilike.%${term}%,phone.ilike.%${term}%`);

  const from = (page - 1) * pageSize;
  const { data, count, error } = await query
    .order('created_at', { ascending: false })
    .order('roll_no', { ascending: false })
    .range(from, from + pageSize - 1);

  if (error) return dbFail(error, 'Could not load members. Please try again.');

  // The fees join is only used for filtering; it is not part of the member.
  const members = ((data ?? []) as unknown as Array<MemberWithRelations & { fees?: unknown }>).map((row) => {
    const { fees: _fees, ...member } = row;
    void _fees;
    return member as MemberWithRelations;
  });

  const total = count ?? 0;
  return NextResponse.json({ members, total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) });
}

/* ------------------------------ POST: create ------------------------------ */

export async function POST(request: NextRequest): Promise<NextResponse> {
  const auth = await requireRole(STAFF_ROLES);
  if (!auth.ok) return auth.response;
  const { current } = auth;

  const body = await readJson(request);
  if (body === undefined) return fail(400, 'The request body must be valid JSON.');

  const parsed = newMemberSchema.safeParse(body);
  if (!parsed.success) return validationFail(parsed.error);
  const input = parsed.data;

  // Same rule as the schema, repeated here so the message is always clear and the server never saves a female member in the gym section.
  if (input.type === 'gym' && input.gender && !(GYM_ALLOWED_GENDERS as readonly string[]).includes(input.gender)) {
    return fail(422, 'The gym is for men only. Choose male.', { gender: 'The gym is for men only. Choose male.' });
  }

  const today = todayKarachi();
  if (daysBetween(today, input.join_date) > MAX_FUTURE_JOIN_DAYS) {
    return fail(422, 'The joining date is too far in the future.', { join_date: 'The joining date is too far in the future.' });
  }
  const dob = emptyToNull(input.dob);
  if (dob && daysBetween(dob, today) < 0) {
    return fail(422, 'Date of birth cannot be in the future.', { dob: 'Date of birth cannot be in the future.' });
  }
  if (dob && daysBetween(dob, today) > MAX_AGE_DAYS) {
    return fail(422, 'Please check the date of birth.', { dob: 'Please check the date of birth.' });
  }

  const supabase = await createClient();

  const pkg = await findPackage(supabase, current.gym_id, input.package_id);
  if (!pkg || !pkg.is_active) {
    return fail(422, 'Choose an active package.', { package_id: 'Choose an active package.' });
  }
  if (pkg.type !== input.type) {
    const message = `This package is for ${pkg.type} members.`;
    return fail(422, message, { package_id: message });
  }

  const batchId = emptyToNull(input.batch_id);
  if (batchId) {
    const problem = await batchProblem(supabase, current.gym_id, batchId, input.type);
    if (problem) return fail(422, problem, { batch_id: problem });
  }

  const photoUrl = emptyToNull(input.photo_url);
  if (photoUrl && !isGymPhotoUrl(photoUrl, current.gym_id)) {
    return fail(422, 'The photo must be uploaded from the member form.', { photo_url: 'Upload the photo again.' });
  }

  // roll_no is left out on purpose: the database trigger assigns GYM-0001 / KRT-0001 safely under a lock.
  const row = {
    gym_id: current.gym_id,
    type: input.type,
    name: input.name.trim(),
    guardian_name: emptyToNull(input.guardian_name),
    phone: toStoredPhone(input.phone),
    whatsapp: toOptionalStoredPhone(input.whatsapp),
    cnic: emptyToNull(input.cnic),
    address: emptyToNull(input.address),
    dob,
    gender: input.type === 'gym' ? 'male' : (input.gender ?? null),
    emergency_contact_name: emptyToNull(input.emergency_contact_name),
    emergency_contact_phone: toOptionalStoredPhone(input.emergency_contact_phone),
    medical_note: emptyToNull(input.medical_note),
    photo_url: photoUrl,
    package_id: pkg.id,
    batch_id: batchId,
    belt: input.type === 'karate' ? (input.belt ?? 'white') : null,
    join_date: input.join_date,
    expiry_date: nextExpiry(pkg, input.join_date),
    status: 'active' as const,
    notes: emptyToNull(input.notes),
  };

  const { data: created, error: insertError } = await supabase
    .from('members')
    .insert(row)
    .select(MEMBER_SELECT)
    .single();

  if (insertError || !created) {
    return dbFail(insertError ?? { message: 'insert failed' }, 'Could not save the member. Please try again.');
  }
  const member = created as unknown as MemberWithRelations;

  // First fee row (unpaid, admission included). If it cannot be saved the new member is removed again, so nothing is half done.
  const feeRows = buildFeeRows(current.gym_id, member.id, pkg, input.join_date);
  if (feeRows.length > 0) {
    const { error: feeError } = await supabase.from('fees').insert(feeRows);
    if (feeError) {
      await createAdminClient().from('members').delete().eq('id', member.id).eq('gym_id', current.gym_id);
      return dbFail(feeError, 'Could not create the first fees. The member was not saved, please try again.');
    }
  }

  await writeAudit(supabase, current, {
    action: 'member_created',
    recordId: member.id,
    newValue: { roll_no: member.roll_no, type: member.type, name: member.name, package_id: pkg.id },
  });

  const firstFee = feeRows[0]?.amount ?? 0;
  return NextResponse.json(
    { member, feeRows: feeRows.length, first_fee: { amount: firstFee, admission_amount: firstFee > 0 ? Math.max(0, pkg.admission_fee ?? 0) : 0 } },
    { status: 201 },
  );
}

/* ------------------------------ PATCH: edit, status, reactivate, exempt ------------------------------ */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD');
const optionalText = (max: number) => z.string().trim().max(max).optional();

const editFieldsSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100).optional(),
    guardian_name: optionalText(100),
    phone: z
      .string()
      .trim()
      .optional()
      .refine((value) => value === undefined || normalizePkPhone(value) !== null, 'Enter a valid Pakistani phone number'),
    whatsapp: z
      .string()
      .trim()
      .optional()
      .refine((value) => !value || normalizePkPhone(value) !== null, 'Enter a valid Pakistani phone number'),
    cnic: z
      .string()
      .trim()
      .optional()
      .refine((value) => !value || /^\d{5}-?\d{7}-?\d$/.test(value), 'CNIC / B-Form must be 13 digits'),
    address: optionalText(300),
    dob: isoDate.or(z.literal('')).optional(),
    gender: z.enum(GENDERS).nullable().optional(),
    emergency_contact_name: optionalText(100),
    emergency_contact_phone: z
      .string()
      .trim()
      .optional()
      .refine((value) => !value || normalizePkPhone(value) !== null, 'Enter a valid Pakistani phone number'),
    medical_note: optionalText(500),
    photo_url: z.string().trim().max(500).optional(),
    package_id: z.guid('Choose a package').optional(),
    batch_id: z.guid().or(z.literal('')).nullable().optional(),
    belt: z.enum(BELT_KEYS).nullable().optional(),
    notes: optionalText(500),
  })
  .strict();

const patchSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('edit'), id: z.guid(), data: editFieldsSchema }),
  z.object({
    action: z.literal('status'),
    id: z.guid(),
    status: z.enum(MEMBER_STATUSES),
    reason: z.string().trim().max(200).optional(),
  }),
  z.object({ action: z.literal('reactivate'), id: z.guid(), expiry_date: isoDate }),
  z.object({ action: z.literal('exempt'), id: z.guid(), exempt: z.boolean() }),
]);

type EditFields = z.infer<typeof editFieldsSchema>;
type MemberPatch = Record<string, string | boolean | null>;

/** Turns validated edit fields into a database patch. Only the fields that were sent are included. */
async function buildEditPatch(
  supabase: Awaited<ReturnType<typeof createClient>>,
  current: CurrentProfile,
  member: Member,
  data: EditFields,
): Promise<{ ok: true; patch: MemberPatch } | { ok: false; response: NextResponse }> {
  const patch: MemberPatch = {};
  const problem = (field: string, message: string) => ({
    ok: false as const,
    response: fail(422, message, { [field]: message }),
  });

  if (data.name !== undefined) patch.name = data.name.trim();
  if (data.phone !== undefined) {
    const phone = toStoredPhone(data.phone);
    if (!phone) return problem('phone', 'Enter a valid Pakistani phone number');
    patch.phone = phone;
  }
  if (data.whatsapp !== undefined) patch.whatsapp = toOptionalStoredPhone(data.whatsapp);
  if (data.emergency_contact_phone !== undefined) {
    patch.emergency_contact_phone = toOptionalStoredPhone(data.emergency_contact_phone);
  }
  if (data.guardian_name !== undefined) {
    const guardian = emptyToNull(data.guardian_name);
    if (member.type === 'karate' && !guardian) return problem('guardian_name', 'Guardian name is required for karate students');
    patch.guardian_name = guardian;
  }
  if (data.cnic !== undefined) patch.cnic = emptyToNull(data.cnic);
  if (data.address !== undefined) patch.address = emptyToNull(data.address);
  if (data.emergency_contact_name !== undefined) patch.emergency_contact_name = emptyToNull(data.emergency_contact_name);
  if (data.medical_note !== undefined) patch.medical_note = emptyToNull(data.medical_note);
  if (data.notes !== undefined) patch.notes = emptyToNull(data.notes);
  if (data.gender !== undefined) {
    if (member.type === 'gym' && data.gender !== null && data.gender !== 'male') {
      return problem('gender', 'The gym is for men only. Choose male.');
    }
    patch.gender = data.gender;
  }

  if (data.dob !== undefined) {
    const dob = emptyToNull(data.dob);
    if (dob && daysBetween(dob, todayKarachi()) < 0) return problem('dob', 'Date of birth cannot be in the future.');
    if (dob && daysBetween(dob, todayKarachi()) > MAX_AGE_DAYS) return problem('dob', 'Please check the date of birth.');
    patch.dob = dob;
  }

  if (data.photo_url !== undefined) {
    const photo = emptyToNull(data.photo_url);
    if (photo && !isGymPhotoUrl(photo, current.gym_id)) return problem('photo_url', 'Upload the photo again.');
    patch.photo_url = photo;
  }

  if (data.package_id !== undefined) {
    const pkg = await findPackage(supabase, current.gym_id, data.package_id);
    if (!pkg || (!pkg.is_active && pkg.id !== member.package_id)) return problem('package_id', 'Choose an active package.');
    if (pkg.type !== member.type) return problem('package_id', `This package is for ${pkg.type} members.`);
    patch.package_id = pkg.id;
  }

  if (data.batch_id !== undefined) {
    const batchId = emptyToNull(data.batch_id);
    if (batchId) {
      const batchIssue = await batchProblem(supabase, current.gym_id, batchId, member.type);
      if (batchIssue) return problem('batch_id', batchIssue);
    }
    patch.batch_id = batchId;
  }

  if (data.belt !== undefined) {
    if (member.type !== 'karate' && data.belt !== null) return problem('belt', 'Only karate students have a belt.');
    patch.belt = member.type === 'karate' ? data.belt : null;
  }

  return { ok: true, patch };
}

async function loadMember(
  supabase: Awaited<ReturnType<typeof createClient>>,
  gymId: string,
  id: string,
): Promise<Member | null> {
  const { data } = await supabase.from('members').select(MEMBER_COLUMNS).eq('id', id).eq('gym_id', gymId).maybeSingle();
  return (data as Member | null) ?? null;
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const auth = await requireRole(STAFF_ROLES);
  if (!auth.ok) return auth.response;
  const { current } = auth;

  const body = await readJson(request);
  if (body === undefined) return fail(400, 'The request body must be valid JSON.');

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return validationFail(parsed.error);
  const command = parsed.data;

  const supabase = await createClient();
  const member = await loadMember(supabase, current.gym_id, command.id);
  if (!member) return fail(404, 'Member not found.');

  const today = todayKarachi();
  let patch: MemberPatch = {};
  let auditAction = 'member_updated';

  switch (command.action) {
    case 'edit': {
      const built = await buildEditPatch(supabase, current, member, command.data);
      if (!built.ok) return built.response;
      patch = built.patch;
      if (Object.keys(patch).length === 0) return fail(422, 'There is nothing to change.');
      break;
    }

    case 'status': {
      if (command.status === member.status) return fail(422, `The member is already ${member.status}.`);
      patch = { status: command.status };
      if (command.status === 'inactive') {
        patch.inactive_since = today;
        patch.inactive_reason = emptyToNull(command.reason) ?? 'Marked inactive by staff';
      } else if (member.status === 'inactive') {
        patch.inactive_since = null;
        patch.inactive_reason = null;
      }
      auditAction = 'member_status_changed';
      break;
    }

    case 'reactivate': {
      if (member.status !== 'inactive' && member.status !== 'expired') {
        return fail(409, 'Only inactive or expired members can be reactivated.');
      }
      if (daysBetween(today, command.expiry_date) < 0) {
        return fail(422, 'The new expiry date cannot be in the past.', { expiry_date: 'The new expiry date cannot be in the past.' });
      }
      patch = { status: 'active', expiry_date: command.expiry_date, inactive_since: null, inactive_reason: null };
      auditAction = 'member_reactivated';
      break;
    }

    case 'exempt': {
      if (command.exempt === member.auto_inactive_exempt) {
        return fail(422, 'The exemption is already set that way.');
      }
      patch = { auto_inactive_exempt: command.exempt };
      auditAction = command.exempt ? 'member_marked_exempt' : 'member_exemption_removed';
      break;
    }
  }

  const { data: saved, error } = await supabase
    .from('members')
    .update(patch)
    .eq('id', member.id)
    .eq('gym_id', current.gym_id)
    .select(MEMBER_SELECT)
    .maybeSingle();

  if (error) return dbFail(error, 'Could not save the changes. Please try again.');
  if (!saved) return fail(403, 'You do not have permission to change this member.');
  const updated = saved as unknown as MemberWithRelations;

  // A reactivated member needs a fee row for this month so fees can be received straight away.
  if (command.action === 'reactivate' && updated.package) {
    const [year, month] = today.split('-').map(Number);
    // Normal monthly fee only: the admission fee is charged once, with the first month, and never again.
    const amount = monthlyAmount(updated.package);
    if (amount > 0 && year && month) {
      await supabase
        .from('fees')
        .upsert(
          { gym_id: current.gym_id, member_id: member.id, month, year, amount, status: 'unpaid' },
          { onConflict: 'member_id,month,year', ignoreDuplicates: true },
        );
    }
  }

  const changedKeys = Object.keys(patch);
  const before = member as unknown as Record<string, unknown>;
  await writeAudit(supabase, current, {
    action: auditAction,
    recordId: member.id,
    oldValue: Object.fromEntries(changedKeys.map((key) => [key, before[key] ?? null])),
    newValue: patch,
  });

  return NextResponse.json({ member: updated });
}
