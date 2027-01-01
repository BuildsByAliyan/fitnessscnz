import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { BELT_KEYS, GENDERS, MEMBER_TYPES, PAYMENT_METHODS } from '@/constants/config';
import { buildNewMemberFeeRows, nextExpiry } from '@/lib/fees';
import { createAdminClient, createClient, getCurrentProfile, type CurrentProfile } from '@/lib/supabase/server';
import { daysBetween, formatDate, formatPKR, normalizePkPhone, todayKarachi } from '@/lib/utils';
import { newMemberSchema, type Member, type Package, type UserRole } from '@/types/member';

/*
 * Online admissions API
 *   POST   /api/admissions   PUBLIC. The website form. multipart/form-data { data: <json>, photo?: <file> } or plain JSON.
 *                            Honeypot, per-IP rate limit, strict validation and a duplicate check. Stores a "pending" row
 *                            (and the photo). The client can only send the fields of the form: gym id, status and fees are
 *                            never read from the request. A gym applicant is always saved as male.
 *   GET    /api/admissions   owner, admin. The queue (?status=pending|approved|rejected&page=&pageSize=&options=1).
 *   PATCH  /api/admissions   owner, admin. { id, action: "approve" | "reject", ... }
 *                            approve: creates the member (roll number from the database), the first fee row (monthly fee +
 *                                     admission fee, gym: 800 + 200 = 1000), can receive it right away and queues a welcome message.
 *                            reject:  saves the reason.
 * The public part uses the service role, because visitors have no database or storage rights. It only ever writes one pending row
 * for the gym found by its slug, and the photo goes to <gym_id>/admissions/ in the member-photos bucket.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STAFF_ROLES: readonly UserRole[] = ['owner', 'admin'];

const PHOTO_BUCKET = 'member-photos';
/** The website form shrinks the photo to about 100 KB, so 2 MB is generous. */
const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
/** The form (fields plus photo) is never bigger than this. */
const SUBMIT_MAX_BYTES = 2.5 * 1024 * 1024;
/** The text part of the form (all fields together) is never bigger than this. */
const DATA_MAX_CHARS = 20_000;

/** Public submissions allowed per visitor (IP address) in one hour. */
const RATE_MAX = 5;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const RATE_MAX_KEYS = 5000;

/** A second request with the same phone number inside this time is treated as a repeat. */
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Most pending requests accepted per day for one gym. More than this is a flood, not real visitors. */
const PENDING_DAY_CAP = 300;

/** A date of birth older than this (about 100 years) is a typing mistake. */
const MAX_AGE_DAYS = 100 * 366;

/** Preferred join dates further away than this are ignored by the staff dialog default. */
const MAX_FUTURE_JOIN_DAYS = 31;

/** Stands in for the member id while the fee rows are only being checked (nothing is saved with it). */
const PLACEHOLDER_MEMBER_ID = '00000000-0000-0000-0000-000000000000';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/* ------------------------------ Response helpers ------------------------------ */

type FieldErrors = Record<string, string>;

function fail(status: number, error: string, extra?: Record<string, unknown>, headers?: Record<string, string>): NextResponse {
  return NextResponse.json({ error, ...extra }, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

function validationFail(error: z.ZodError): NextResponse {
  const fields: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join('.');
    if (key && !(key in fields)) fields[key] = issue.message;
  }
  return fail(422, error.issues[0]?.message ?? 'Please check the form and try again.', { fields });
}

type AuthResult = { ok: true; current: CurrentProfile } | { ok: false; response: NextResponse };

async function requireStaff(): Promise<AuthResult> {
  const current = await getCurrentProfile();
  if (!current) return { ok: false, response: fail(401, 'Please log in again.') };
  if (!STAFF_ROLES.includes(current.role)) return { ok: false, response: fail(403, 'You do not have permission to do this.') };
  return { ok: true, current };
}

function dbFail(error: { code?: string; message: string }, fallback: string): NextResponse {
  if (error.code === '42501') return fail(403, 'You do not have permission to do this.');
  if (error.code === '23505') return fail(409, 'This was changed by someone else. Please reload and try again.');
  if (error.code === '23514' || error.code === '23000' || error.code === '22P02') {
    return fail(422, 'Some of the values are not allowed. Please check and try again.');
  }
  return fail(500, fallback);
}

type ServerClient = Awaited<ReturnType<typeof createClient>>;
type FeePricing = Pick<Package, 'price' | 'duration_months' | 'admission_fee'>;

/* ------------------------------ Value helpers ------------------------------ */

function emptyToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** Local style used everywhere in the app: mobile "0300-1234567", landline "02135123456". */
function toStoredPhone(raw: string | null | undefined): string | null {
  const normalised = normalizePkPhone(raw);
  if (!normalised) return null;
  const national = normalised.slice(3);
  return /^3\d{9}$/.test(national) ? `0${national.slice(0, 3)}-${national.slice(3)}` : `0${national}`;
}

function toOptionalStoredPhone(raw: string | null | undefined): string | null {
  return emptyToNull(raw) ? toStoredPhone(raw) : null;
}

function readString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/* ------------------------------ Rate limit (public POST) ------------------------------ */

/*
 * In-memory counters per visitor: at most RATE_MAX public submissions per IP address per hour (applications and website
 * messages together). Each server instance counts for itself, which is enough to stop a script or a stuck form; the
 * duplicate-phone check below works across instances because it reads the database. For a bigger site replace this
 * Map with a database table or Redis; the function keeps the same shape.
 */
const attempts = new Map<string, number[]>();

/** Returns 0 when the visitor may submit, otherwise the seconds to wait. */
function checkRateLimit(key: string, now: number = Date.now()): number {
  const times = (attempts.get(key) ?? []).filter((time) => time > now - RATE_WINDOW_MS);

  if (times.length >= RATE_MAX) {
    attempts.set(key, times);
    return Math.max(1, Math.ceil(((times[0] ?? now) + RATE_WINDOW_MS - now) / 1000));
  }

  times.push(now);
  attempts.set(key, times);

  if (attempts.size > RATE_MAX_KEYS) {
    for (const [stored, stamps] of attempts) {
      if (stamps.every((time) => time <= now - RATE_WINDOW_MS)) attempts.delete(stored);
    }
  }
  return 0;
}

/** The visitor's IP as set by the hosting platform. "unknown" when there is no header (local development). */
function visitorKey(request: NextRequest): string {
  const real = request.headers.get('x-real-ip')?.trim();
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return (real || forwarded || 'unknown').slice(0, 64);
}

/* ------------------------------ POST: public form ------------------------------ */

const optionalText = (max: number) => z.string().trim().max(max).optional();

const submitSchema = z
  .strictObject({
    gym_slug: z.string().trim().toLowerCase().max(60).optional(),
    type: z.enum(MEMBER_TYPES),
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
    guardian_name: optionalText(100),
    phone: z
      .string()
      .trim()
      .min(1, 'Phone number is required')
      .refine((value) => normalizePkPhone(value) !== null, 'Enter a valid Pakistani phone number'),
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
    dob: z.iso.date('Use the format YYYY-MM-DD').or(z.literal('')).optional(),
    gender: z.enum(GENDERS).optional(),
    emergency_contact_name: optionalText(100),
    emergency_contact_phone: z
      .string()
      .trim()
      .optional()
      .refine((value) => !value || normalizePkPhone(value) !== null, 'Enter a valid Pakistani phone number'),
    medical_note: optionalText(500),
    package_id: z.guid('Choose a package'),
    batch_id: z.guid().or(z.literal('')).optional(),
    preferred_join_date: z.iso.date('Use the format YYYY-MM-DD').or(z.literal('')).optional(),
    notes: optionalText(500),
    /** Honeypot: a hidden field that people leave empty and bots fill in. Checked before this schema runs. */
    website: z.string().max(300).optional(),
  })
  .refine((value) => value.type !== 'karate' || Boolean(value.guardian_name?.trim()), {
    path: ['guardian_name'],
    message: 'Guardian name is required for karate students',
  });

type SubmitInput = z.infer<typeof submitSchema>;

/* ------------------------------ POST: website message (inquiry) ------------------------------ */

/** The small "send us a message" form of the website. It is not an application: no package, no photo. */
const inquirySchema = z.strictObject({
  kind: z.literal('inquiry'),
  gym_slug: z.string().trim().toLowerCase().max(60).optional(),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  phone: z
    .string()
    .trim()
    .min(1, 'Phone number is required')
    .refine((value) => normalizePkPhone(value) !== null, 'Enter a valid Pakistani phone number'),
  message: z.string().trim().min(5, 'Write at least 5 characters').max(500),
  /** Honeypot: a hidden field that people leave empty and bots fill in. Checked before this schema runs. */
  website: z.string().max(300).optional(),
});

function isInquiry(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as Record<string, unknown>).kind === 'inquiry';
}

/**
 * Saves a website message as a pending row of the admissions queue (form_data.source = "inquiry"),
 * so the front desk sees it next to the applications and can call back, then approve or reject it.
 */
async function handleInquiry(data: unknown): Promise<NextResponse> {
  const parsed = inquirySchema.safeParse(data);
  if (!parsed.success) return validationFail(parsed.error);
  const input = parsed.data;

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    return fail(503, 'Messages are not available right now. Please call the gym.');
  }

  const slug = input.gym_slug || process.env.NEXT_PUBLIC_DEFAULT_GYM_SLUG || 'fitness-scnz';
  if (!SLUG_PATTERN.test(slug)) return fail(404, 'Gym not found.');
  const { data: gymData, error: gymError } = await admin.from('gyms').select('id').eq('slug', slug).maybeSingle();
  if (gymError) return fail(500, 'Could not send your message. Please try again.');
  if (!gymData) return fail(404, 'Gym not found.');
  const gymId = (gymData as { id: string }).id;

  const phone = toStoredPhone(input.phone);
  if (!phone) return fail(422, 'Enter a valid Pakistani phone number', { fields: { phone: 'Enter a valid Pakistani phone number' } });

  // Pressing the button twice must not create two rows: the visitor still sees "sent".
  const since = new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString();
  const { count: repeats } = await admin
    .from('admissions_online')
    .select('id', { count: 'exact', head: true })
    .eq('gym_id', gymId)
    .eq('status', 'pending')
    .eq('applicant_phone', phone)
    .eq('form_data->>source', 'inquiry')
    .gte('created_at', since);
  if ((repeats ?? 0) > 0) return NextResponse.json({ ok: true, duplicate: true }, { status: 200 });

  const { data: created, error: insertError } = await admin
    .from('admissions_online')
    .insert({
      gym_id: gymId,
      form_data: { source: 'inquiry', name: input.name.trim(), phone, notes: input.message.trim() },
    })
    .select('id')
    .single();
  if (insertError || !created) return fail(500, 'Could not send your message. Please try again.');

  return NextResponse.json({ ok: true, id: (created as { id: string }).id }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}

type PhotoKind = { ext: 'jpg' | 'png' | 'webp'; contentType: string };

/** Looks at the first bytes of the file, not at the name or the type the browser claims. */
function sniffPhoto(bytes: Uint8Array): PhotoKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { ext: 'png', contentType: 'image/png' };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  return null;
}

interface RawSubmission {
  data: unknown;
  photo: File | null;
}

async function readSubmission(request: NextRequest): Promise<RawSubmission | NextResponse> {
  const length = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(length) && length > SUBMIT_MAX_BYTES) return fail(413, 'The photo is too big. Please choose a smaller one.');

  const contentType = request.headers.get('content-type') ?? '';
  try {
    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      const rawData = form.get('data');
      if (typeof rawData !== 'string') return fail(400, 'The form data is missing.');
      if (rawData.length > DATA_MAX_CHARS) return fail(413, 'The form is too big.');
      const photo = form.get('photo');
      return { data: JSON.parse(rawData) as unknown, photo: photo instanceof File && photo.size > 0 ? photo : null };
    }
    const text = await request.text();
    if (text.length > DATA_MAX_CHARS) return fail(413, 'The form is too big.');
    return { data: JSON.parse(text) as unknown, photo: null };
  } catch {
    return fail(400, 'The request could not be read.');
  }
}

/** True when a robot filled the hidden field. */
function honeypotFilled(data: unknown): boolean {
  if (!isRecord(data)) return false;
  const value = data.website;
  return typeof value === 'string' && value.trim() !== '';
}

async function handleApplication(submission: RawSubmission): Promise<NextResponse> {

  const parsed = submitSchema.safeParse(submission.data);
  if (!parsed.success) return validationFail(parsed.error);
  const input: SubmitInput = parsed.data;

  // The gym is for men only. Karate takes both, and a karate applicant must say which.
  if (input.type === 'gym' && input.gender && input.gender !== 'male') {
    return fail(422, 'The gym is for men only.', { fields: { gender: 'The gym is for men only.' } });
  }
  if (input.type === 'karate' && !input.gender) {
    return fail(422, 'Choose male or female.', { fields: { gender: 'Choose male or female.' } });
  }
  const gender: Member['gender'] = input.type === 'gym' ? 'male' : (input.gender ?? null);

  const today = todayKarachi();
  const dob = emptyToNull(input.dob);
  if (dob && daysBetween(dob, today) < 0) {
    return fail(422, 'Date of birth cannot be in the future.', { fields: { dob: 'Date of birth cannot be in the future.' } });
  }
  if (dob && daysBetween(dob, today) > MAX_AGE_DAYS) {
    return fail(422, 'Please check the date of birth.', { fields: { dob: 'Please check the date of birth.' } });
  }
  const preferredJoin = emptyToNull(input.preferred_join_date);
  if (preferredJoin && (daysBetween(today, preferredJoin) < 0 || daysBetween(today, preferredJoin) > 60)) {
    return fail(422, 'Choose a start date within the next 60 days.', { fields: { preferred_join_date: 'Choose a start date within the next 60 days.' } });
  }

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    return fail(503, 'Admissions are not available right now. Please call the gym.');
  }

  // The gym is found by slug (the website passes it or the default gym of this deployment is used).
  const slug = input.gym_slug || process.env.NEXT_PUBLIC_DEFAULT_GYM_SLUG || 'fitness-scnz';
  if (!SLUG_PATTERN.test(slug)) return fail(404, 'Gym not found.');
  const { data: gymData, error: gymError } = await admin.from('gyms').select('id, name').eq('slug', slug).maybeSingle();
  if (gymError) return fail(500, 'Could not send your request. Please try again.');
  if (!gymData) return fail(404, 'Gym not found.');
  const gym = gymData as { id: string; name: string };

  const { data: pkgData } = await admin
    .from('packages')
    .select('id, type, is_active')
    .eq('id', input.package_id)
    .eq('gym_id', gym.id)
    .maybeSingle();
  const pkg = pkgData as { id: string; type: Member['type']; is_active: boolean } | null;
  if (!pkg || !pkg.is_active) return fail(422, 'Choose a package.', { fields: { package_id: 'Choose a package.' } });
  if (pkg.type !== input.type) {
    const message = `This package is for ${pkg.type} members.`;
    return fail(422, message, { fields: { package_id: message } });
  }

  const batchId = emptyToNull(input.batch_id);
  if (batchId) {
    const { data: batchData } = await admin.from('batches').select('id, type, is_active').eq('id', batchId).eq('gym_id', gym.id).maybeSingle();
    const batch = batchData as { id: string; type: Member['type']; is_active: boolean } | null;
    if (!batch || !batch.is_active || batch.type !== input.type) {
      return fail(422, 'Choose a timing from the list.', { fields: { batch_id: 'Choose a timing from the list.' } });
    }
  }

  const phone = toStoredPhone(input.phone);
  if (!phone) return fail(422, 'Enter a valid Pakistani phone number', { fields: { phone: 'Enter a valid Pakistani phone number' } });

  // The same person pressing the button twice, or from two phones: one pending request is enough.
  const since = new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString();
  const { count: repeats } = await admin
    .from('admissions_online')
    .select('id', { count: 'exact', head: true })
    .eq('gym_id', gym.id)
    .eq('status', 'pending')
    .eq('applicant_phone', phone)
    .gte('created_at', since);
  if ((repeats ?? 0) > 0) {
    return fail(409, 'We have already received your request. The gym will call you soon.', { duplicate: true });
  }

  // A flood of fake requests (many phones, many addresses) must not fill the owner's queue or the storage.
  const { count: pendingToday } = await admin
    .from('admissions_online')
    .select('id', { count: 'exact', head: true })
    .eq('gym_id', gym.id)
    .eq('status', 'pending')
    .gte('created_at', since);
  if ((pendingToday ?? 0) >= PENDING_DAY_CAP) {
    return fail(429, 'The gym is receiving too many requests right now. Please call the gym.');
  }

  // Photo: checked by its first bytes, then saved in the gym's folder.
  let photoPath: string | null = null;
  let photoUrl: string | null = null;
  if (submission.photo) {
    if (submission.photo.size > PHOTO_MAX_BYTES) {
      return fail(422, 'The photo is bigger than 2 MB. Choose a smaller one.', { fields: { photo: 'The photo is bigger than 2 MB.' } });
    }
    const bytes = new Uint8Array(await submission.photo.arrayBuffer());
    const kind = sniffPhoto(bytes);
    if (!kind) return fail(422, 'Choose a JPG, PNG or WebP photo.', { fields: { photo: 'Choose a JPG, PNG or WebP photo.' } });

    photoPath = `${gym.id}/admissions/${crypto.randomUUID()}.${kind.ext}`;
    const { error: uploadError } = await admin.storage.from(PHOTO_BUCKET).upload(photoPath, bytes, { contentType: kind.contentType, upsert: false });
    if (uploadError) return fail(500, 'The photo could not be saved. Please try again.');
    photoUrl = admin.storage.from(PHOTO_BUCKET).getPublicUrl(photoPath).data.publicUrl;
  }

  const formData = {
    source: 'website',
    type: input.type,
    name: input.name.trim(),
    guardian_name: emptyToNull(input.guardian_name),
    phone,
    whatsapp: toOptionalStoredPhone(input.whatsapp),
    cnic: emptyToNull(input.cnic),
    address: emptyToNull(input.address),
    dob,
    gender,
    emergency_contact_name: emptyToNull(input.emergency_contact_name),
    emergency_contact_phone: toOptionalStoredPhone(input.emergency_contact_phone),
    medical_note: emptyToNull(input.medical_note),
    package_id: pkg.id,
    batch_id: batchId,
    preferred_join_date: preferredJoin,
    notes: emptyToNull(input.notes),
  };

  const { data: created, error: insertError } = await admin
    .from('admissions_online')
    .insert({ gym_id: gym.id, form_data: formData, photo_url: photoUrl })
    .select('id')
    .single();

  if (insertError || !created) {
    // Do not leave an unused photo behind.
    if (photoPath) await admin.storage.from(PHOTO_BUCKET).remove([photoPath]);
    return fail(500, 'Could not send your request. Please try again.');
  }

  return NextResponse.json({ ok: true, id: (created as { id: string }).id }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const key = visitorKey(request);
  // No IP header means local development, where every request would share one counter.
  const wait = key === 'unknown' && process.env.NODE_ENV !== 'production' ? 0 : checkRateLimit(key);
  if (wait > 0) {
    return fail(429, 'Too many requests. Please try again later.', { retry_after: wait }, { 'Retry-After': String(wait) });
  }

  try {
    const submission = await readSubmission(request);
    if (submission instanceof NextResponse) return submission;

    // A robot filled the hidden field. Answer "ok" and save nothing, so it learns nothing.
    if (honeypotFilled(submission.data)) return NextResponse.json({ ok: true }, { status: 201 });

    if (isInquiry(submission.data)) return await handleInquiry(submission.data);
    return await handleApplication(submission);
  } catch {
    // Never show a stack trace or a database message to a visitor.
    return fail(500, 'Something went wrong. Please try again.');
  }
}

/* ------------------------------ GET: queue ------------------------------ */

const getQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected']).default('pending'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  options: z.enum(['1', '0', 'true', 'false']).default('0'),
});

const ADMISSION_COLUMNS =
  'id, gym_id, status, form_data, photo_url, reject_reason, reviewed_by, reviewed_at, member_id, created_at, applicant_name, applicant_phone';

interface AdmissionRow {
  id: string;
  gym_id: string;
  status: 'pending' | 'approved' | 'rejected';
  form_data: Record<string, unknown>;
  photo_url: string | null;
  reject_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  member_id: string | null;
  created_at: string;
  applicant_name: string | null;
  applicant_phone: string | null;
}

type PackageBrief = Pick<Package, 'id' | 'name' | 'type' | 'price' | 'duration_months' | 'admission_fee'>;
interface BatchBrief {
  id: string;
  name: string;
  type: Member['type'];
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { current } = auth;

  const parsed = getQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return validationFail(parsed.error);
  const query = parsed.data;

  const supabase = await createClient();
  const from = (query.page - 1) * query.pageSize;

  const countFor = (status: 'pending' | 'approved' | 'rejected') =>
    supabase.from('admissions_online').select('id', { count: 'exact', head: true }).eq('gym_id', current.gym_id).eq('status', status);

  const [listResult, pendingCount, approvedCount, rejectedCount] = await Promise.all([
    supabase
      .from('admissions_online')
      .select(ADMISSION_COLUMNS, { count: 'exact' })
      .eq('gym_id', current.gym_id)
      .eq('status', query.status)
      .order(query.status === 'pending' ? 'created_at' : 'reviewed_at', { ascending: query.status === 'pending', nullsFirst: false })
      .range(from, from + query.pageSize - 1),
    countFor('pending'),
    countFor('approved'),
    countFor('rejected'),
  ]);
  if (listResult.error) return dbFail(listResult.error, 'Could not load the admissions. Please try again.');

  const rows = (listResult.data ?? []) as unknown as AdmissionRow[];

  // Names of the packages, batches and (for approved ones) the roll numbers.
  const packageIds = [...new Set(rows.map((row) => readString(row.form_data, 'package_id')).filter((id): id is string => Boolean(id)))];
  const batchIds = [...new Set(rows.map((row) => readString(row.form_data, 'batch_id')).filter((id): id is string => Boolean(id)))];
  const memberIds = rows.map((row) => row.member_id).filter((id): id is string => Boolean(id));

  const [packagesResult, batchesResult, membersResult] = await Promise.all([
    packageIds.length > 0
      ? supabase.from('packages').select('id, name, type, price, duration_months, admission_fee').eq('gym_id', current.gym_id).in('id', packageIds)
      : Promise.resolve({ data: [], error: null }),
    batchIds.length > 0
      ? supabase.from('batches').select('id, name, type').eq('gym_id', current.gym_id).in('id', batchIds)
      : Promise.resolve({ data: [], error: null }),
    memberIds.length > 0
      ? supabase.from('members').select('id, roll_no').eq('gym_id', current.gym_id).in('id', memberIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const packageMap = new Map(((packagesResult.data ?? []) as PackageBrief[]).map((pkg) => [pkg.id, pkg]));
  const batchMap = new Map(((batchesResult.data ?? []) as BatchBrief[]).map((batch) => [batch.id, batch]));
  const rollMap = new Map(((membersResult.data ?? []) as Array<{ id: string; roll_no: string }>).map((member) => [member.id, member.roll_no]));

  const items = rows.map((row) => {
    const form = row.form_data;
    const packageId = readString(form, 'package_id');
    const batchId = readString(form, 'batch_id');
    return {
      id: row.id,
      status: row.status,
      created_at: row.created_at,
      reviewed_at: row.reviewed_at,
      reject_reason: row.reject_reason,
      photo_url: row.photo_url,
      member_id: row.member_id,
      roll_no: row.member_id ? (rollMap.get(row.member_id) ?? null) : null,
      form,
      package: packageId ? (packageMap.get(packageId) ?? null) : null,
      batch: batchId ? (batchMap.get(batchId) ?? null) : null,
    };
  });

  let options: { packages: PackageBrief[]; batches: BatchBrief[] } | undefined;
  if (query.options === '1' || query.options === 'true') {
    const [allPackages, allBatches] = await Promise.all([
      supabase
        .from('packages')
        .select('id, name, type, price, duration_months, admission_fee')
        .eq('gym_id', current.gym_id)
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
      supabase.from('batches').select('id, name, type').eq('gym_id', current.gym_id).eq('is_active', true).order('name', { ascending: true }),
    ]);
    options = { packages: (allPackages.data ?? []) as PackageBrief[], batches: (allBatches.data ?? []) as BatchBrief[] };
  }

  return NextResponse.json(
    {
      items,
      total: listResult.count ?? 0,
      page: query.page,
      pageSize: query.pageSize,
      counts: { pending: pendingCount.count ?? 0, approved: approvedCount.count ?? 0, rejected: rejectedCount.count ?? 0 },
      ...(options ? { options } : {}),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/* ------------------------------ PATCH: approve or reject ------------------------------ */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD');

const approveSchema = z.object({
  action: z.literal('approve'),
  id: z.guid(),
  /** Joining date. Default: the preferred date of the applicant if it is today or later, otherwise today. */
  join_date: isoDate.optional(),
  /** Staff may change what the applicant picked. "" for batch_id means no batch. */
  package_id: z.guid().optional(),
  batch_id: z.guid().or(z.literal('')).optional(),
  belt: z.enum(BELT_KEYS).optional(),
  /** Receive the fee of the first months at the same time (paid in full). */
  receive_fee: z
    .object({
      months: z.number().int().min(1).max(12),
      method: z.enum(PAYMENT_METHODS),
      discount: z.number().int().min(0).max(10_000_000).default(0),
    })
    .optional(),
});

const rejectSchema = z.object({
  action: z.literal('reject'),
  id: z.guid(),
  reason: z.string().trim().min(3, 'Please give a reason (at least 3 characters).').max(300).optional().or(z.literal('')),
});

const patchSchema = z.discriminatedUnion('action', [approveSchema, rejectSchema]);

async function writeAudit(
  supabase: ServerClient,
  current: CurrentProfile,
  entry: { action: string; table: 'admissions_online' | 'members'; recordId: string; oldValue?: Record<string, unknown>; newValue?: Record<string, unknown> },
): Promise<void> {
  // Best effort: the change is already saved, so a failed log entry must not undo it.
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

type NewFeeInsert = { gym_id: string; member_id: string; month: number; year: number; amount: number; status: 'unpaid' };

/**
 * Fee rows of a new member, from the shared helper in lib/fees.ts (the same one the member API uses).
 * The first month is the monthly fee plus the one-time admission fee (gym: 800 + 200 = 1000); later months are the
 * normal monthly fee. The monthly cron adds the following months and never charges the admission fee again.
 */
function buildFeeRows(gymId: string, memberId: string, pkg: FeePricing, joinDate: string): NewFeeInsert[] {
  const months = Math.min(12, Math.max(1, Math.trunc(pkg.duration_months)));
  return buildNewMemberFeeRows(pkg, joinDate, { months })
    .filter((row) => row.amount > 0)
    .map((row) => ({ gym_id: gymId, member_id: memberId, month: row.month, year: row.year, amount: row.amount, status: 'unpaid' as const }));
}

/** Splits a discount over months in proportion to their amounts; every month keeps at least 1 PKR to pay. */
function splitDiscount(amounts: readonly number[], discount: number): number[] {
  const gross = amounts.reduce((sum, amount) => sum + amount, 0);
  if (discount <= 0 || gross <= 0) return amounts.map(() => 0);

  const parts = amounts.map((amount) => Math.floor((discount * amount) / gross));
  let rest = discount - parts.reduce((sum, part) => sum + part, 0);
  let progressed = true;
  while (rest > 0 && progressed) {
    progressed = false;
    for (let index = 0; index < parts.length && rest > 0; index += 1) {
      if ((amounts[index] ?? 0) - 1 - (parts[index] ?? 0) > 0) {
        parts[index] = (parts[index] ?? 0) + 1;
        rest -= 1;
        progressed = true;
      }
    }
  }
  return parts;
}

/** What may follow the gym folder in a photo address: letters, digits, dot, dash, underscore and one slash between parts. */
const PHOTO_PATH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;

/**
 * Only photos in this gym's folder of the member-photos bucket are accepted for a member.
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

function welcomeMessage(args: {
  name: string;
  gymName: string;
  rollNo: string;
  planName: string;
  validTill: string | null;
  paid: number;
  due: number;
}): string {
  const till = args.validTill ? formatDate(args.validTill) : null;
  return (
    `Assalam o Alaikum ${args.name}, welcome to ${args.gymName}! Your roll number is ${args.rollNo} (${args.planName}).` +
    (till ? ` Your membership is valid till ${till}.` : '') +
    (args.paid > 0 ? ` We received ${formatPKR(args.paid)}, thank you.` : '') +
    (args.due > 0 ? ` Fee still to pay: ${formatPKR(args.due)}. Please pay at the reception.` : '') +
    ' Your member card will be ready soon.'
  );
}

async function approve(
  supabase: ServerClient,
  current: CurrentProfile,
  input: z.infer<typeof approveSchema>,
): Promise<NextResponse> {
  const today = todayKarachi();

  // 1. Read the request.
  const { data: found, error: readError } = await supabase
    .from('admissions_online')
    .select(ADMISSION_COLUMNS)
    .eq('id', input.id)
    .eq('gym_id', current.gym_id)
    .maybeSingle();
  if (readError) return dbFail(readError, 'Could not read the admission. Please try again.');
  if (!found) return fail(404, 'Admission not found.');
  const admission = found as unknown as AdmissionRow;
  if (admission.status !== 'pending') return fail(409, `This admission was already ${admission.status}.`);

  const form = isRecord(admission.form_data) ? admission.form_data : {};

  // 2. Work out the final values and check them before anything is saved.
  const requestedJoin = readString(form, 'preferred_join_date');
  const joinDate = input.join_date ?? (requestedJoin && daysBetween(today, requestedJoin) >= 0 ? requestedJoin : today);
  if (daysBetween(today, joinDate) > MAX_FUTURE_JOIN_DAYS) {
    return fail(422, 'The joining date is too far in the future.', { fields: { join_date: 'The joining date is too far in the future.' } });
  }

  const packageId = input.package_id ?? readString(form, 'package_id');
  if (!packageId) return fail(422, 'Choose a package.', { fields: { package_id: 'Choose a package.' } });
  const { data: pkgData } = await supabase
    .from('packages')
    .select('id, name, type, duration_months, price, admission_fee, is_active')
    .eq('id', packageId)
    .eq('gym_id', current.gym_id)
    .maybeSingle();
  const pkg = pkgData as (Pick<Package, 'id' | 'name' | 'type' | 'duration_months' | 'price' | 'admission_fee'> & { is_active: boolean }) | null;
  if (!pkg || !pkg.is_active) return fail(422, 'Choose an active package.', { fields: { package_id: 'Choose an active package.' } });

  const formType = readString(form, 'type') === 'karate' ? 'karate' : 'gym';
  if (pkg.type !== formType) {
    const message = `This package is for ${pkg.type} members.`;
    return fail(422, message, { fields: { package_id: message } });
  }

  const batchId = input.batch_id !== undefined ? emptyToNull(input.batch_id) : (readString(form, 'batch_id') ?? null);
  if (batchId) {
    const { data: batchData } = await supabase.from('batches').select('id, type, is_active').eq('id', batchId).eq('gym_id', current.gym_id).maybeSingle();
    const batch = batchData as { id: string; type: Member['type']; is_active: boolean } | null;
    if (!batch || !batch.is_active) return fail(422, 'Choose an active batch.', { fields: { batch_id: 'Choose an active batch.' } });
    if (batch.type !== formType) {
      const message = `This batch is for ${batch.type} members.`;
      return fail(422, message, { fields: { batch_id: message } });
    }
  }

  const photoUrl = admission.photo_url && isGymPhotoUrl(admission.photo_url, current.gym_id) ? admission.photo_url : undefined;

  // The same rules as a walk-in member (newMemberSchema), so an invalid old request cannot create a bad member.
  const checked = newMemberSchema.safeParse({
    type: formType,
    name: readString(form, 'name') ?? '',
    guardian_name: readString(form, 'guardian_name'),
    phone: readString(form, 'phone') ?? '',
    whatsapp: readString(form, 'whatsapp'),
    cnic: readString(form, 'cnic'),
    address: readString(form, 'address'),
    dob: readString(form, 'dob'),
    // The gym is for men only: an old gym request is saved as male. Karate keeps what the applicant chose.
    gender: formType === 'gym' ? 'male' : readString(form, 'gender'),
    emergency_contact_name: readString(form, 'emergency_contact_name'),
    emergency_contact_phone: readString(form, 'emergency_contact_phone'),
    medical_note: readString(form, 'medical_note'),
    photo_url: photoUrl,
    package_id: pkg.id,
    batch_id: batchId ?? undefined,
    belt: formType === 'karate' ? (input.belt ?? 'white') : undefined,
    join_date: joinDate,
    notes: readString(form, 'notes'),
  });
  if (!checked.success) {
    return fail(422, `The application is not complete: ${checked.error.issues[0]?.message ?? 'please check the details'}.`);
  }
  const data = checked.data;

  // Fee to receive now: checked before the member is created. The first month includes the admission fee.
  const feeRows = buildFeeRows(current.gym_id, PLACEHOLDER_MEMBER_ID, pkg, joinDate);
  const payNow = input.receive_fee;
  if (payNow) {
    if (feeRows.length === 0) return fail(422, 'This package has no fee to receive.', { fields: { receive_fee: 'This package has no fee to receive.' } });
    const months = Math.min(payNow.months, feeRows.length);
    const gross = feeRows.slice(0, months).reduce((sum, row) => sum + row.amount, 0);
    if (payNow.discount > 0 && gross - payNow.discount < months) {
      return fail(422, 'The discount is too large.', { fields: { discount: 'The discount is too large.' } });
    }
  }

  // 3. Claim the request. Only one person can approve it, even when two click at the same time.
  const reviewedAt = new Date().toISOString();
  const { data: claimed, error: claimError } = await supabase
    .from('admissions_online')
    .update({ status: 'approved', reviewed_by: current.user.id, reviewed_at: reviewedAt, reject_reason: null })
    .eq('id', admission.id)
    .eq('gym_id', current.gym_id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();
  if (claimError) return dbFail(claimError, 'Could not approve the admission. Please try again.');
  if (!claimed) return fail(409, 'This admission was just handled by someone else.');

  const revertClaim = async (): Promise<void> => {
    await supabase
      .from('admissions_online')
      .update({ status: 'pending', reviewed_by: null, reviewed_at: null, member_id: null })
      .eq('id', admission.id)
      .eq('gym_id', current.gym_id);
  };

  // 4. Create the member. roll_no is left out on purpose: the database assigns GYM-0001 / KRT-0001 safely.
  const memberRow = {
    gym_id: current.gym_id,
    type: data.type,
    name: data.name.trim(),
    guardian_name: emptyToNull(data.guardian_name),
    phone: toStoredPhone(data.phone),
    whatsapp: toOptionalStoredPhone(data.whatsapp),
    cnic: emptyToNull(data.cnic),
    address: emptyToNull(data.address),
    dob: emptyToNull(data.dob),
    gender: data.type === 'gym' ? 'male' : (data.gender ?? null),
    emergency_contact_name: emptyToNull(data.emergency_contact_name),
    emergency_contact_phone: toOptionalStoredPhone(data.emergency_contact_phone),
    medical_note: emptyToNull(data.medical_note),
    photo_url: emptyToNull(data.photo_url),
    package_id: pkg.id,
    batch_id: batchId,
    belt: data.type === 'karate' ? (data.belt ?? 'white') : null,
    join_date: joinDate,
    expiry_date: nextExpiry(pkg, joinDate),
    status: 'active' as const,
    notes: emptyToNull(data.notes),
  };

  const { data: createdMember, error: memberError } = await supabase
    .from('members')
    .insert(memberRow)
    .select('id, roll_no, name, phone, whatsapp, expiry_date')
    .single();
  if (memberError || !createdMember) {
    await revertClaim();
    return dbFail(memberError ?? { message: 'insert failed' }, 'Could not create the member. The admission is still pending, please try again.');
  }
  const member = createdMember as { id: string; roll_no: string; name: string; phone: string; whatsapp: string | null; expiry_date: string | null };

  // 5. First fee rows. If they cannot be saved the new member is removed again, so nothing is half done.
  const rows = buildFeeRows(current.gym_id, member.id, pkg, joinDate);
  let savedFees: Array<{ id: string; month: number; year: number; amount: number }> = [];
  if (rows.length > 0) {
    const { data: feeData, error: feeError } = await supabase.from('fees').insert(rows).select('id, month, year, amount');
    if (feeError) {
      await createAdminClient().from('members').delete().eq('id', member.id).eq('gym_id', current.gym_id);
      await revertClaim();
      return dbFail(feeError, 'Could not create the first fees. Nothing was saved, please try again.');
    }
    savedFees = ((feeData ?? []) as Array<{ id: string; month: number; year: number; amount: number }>).sort(
      (a, b) => a.year * 12 + a.month - (b.year * 12 + b.month),
    );
  }

  // 6. Link the member to the request.
  const { error: linkError } = await supabase.from('admissions_online').update({ member_id: member.id }).eq('id', admission.id).eq('gym_id', current.gym_id);
  const warnings: string[] = [];
  if (linkError) warnings.push('The member was created, but could not be linked to this request.');

  // 7. Receive the first months' fee (optional). The member exists already, so a problem here is only a warning.
  let receiptNo: string | null = null;
  let paid = 0;
  let paidMonths = 0;
  if (payNow && savedFees.length > 0) {
    const chosen = savedFees.slice(0, Math.min(payNow.months, savedFees.length));
    const discounts = splitDiscount(chosen.map((row) => row.amount), payNow.discount);
    const receipt = await supabase.rpc('next_receipt_no', { p_gym_id: current.gym_id });

    if (receipt.error || typeof receipt.data !== 'string') {
      warnings.push('The member was created, but the fee could not be received. Receive it from the Fees page.');
    } else {
      const payments = chosen.map((row, index) => ({
        gym_id: current.gym_id,
        member_id: member.id,
        month: row.month,
        year: row.year,
        amount: row.amount,
        discount: discounts[index] ?? 0,
        paid_amount: row.amount - (discounts[index] ?? 0),
        method: payNow.method,
        receipt_no: receipt.data as string,
        received_by: current.user.id,
        paid_date: today,
      }));
      const { error: payError } = await supabase.from('fees').upsert(payments, { onConflict: 'member_id,month,year' });
      if (payError) {
        warnings.push('The member was created, but the fee could not be received. Receive it from the Fees page.');
      } else {
        receiptNo = receipt.data;
        paid = payments.reduce((sum, row) => sum + row.paid_amount, 0);
        paidMonths = payments.length;
      }
    }
  }

  // 8. Welcome message (saved as "queued"; Phase 29 sends or opens it).
  let welcome: 'queued' | 'failed' = 'queued';
  const { data: gymData } = await supabase.from('gyms').select('name').eq('id', current.gym_id).maybeSingle();
  const gymName = (gymData as { name: string } | null)?.name ?? 'the gym';
  const phone = normalizePkPhone(member.whatsapp ?? member.phone);
  const firstFee = savedFees[0]?.amount ?? 0;
  const due = paidMonths > 0 ? 0 : firstFee;
  const { error: notifyError } = await supabase.from('notifications_log').insert({
    gym_id: current.gym_id,
    member_id: member.id,
    type: 'welcome',
    channel: 'whatsapp',
    phone,
    message: welcomeMessage({
      name: member.name,
      gymName,
      rollNo: member.roll_no,
      planName: pkg.name,
      validTill: member.expiry_date,
      paid,
      due,
    }),
    status: phone ? 'queued' : 'failed',
    error: phone ? null : 'No valid WhatsApp or phone number',
    dedupe_key: `welcome:${member.id}`,
    created_by: current.user.id,
  });
  if (notifyError || !phone) welcome = 'failed';

  // 9. Audit trail.
  await writeAudit(supabase, current, {
    action: 'admission_approved',
    table: 'admissions_online',
    recordId: admission.id,
    oldValue: { status: 'pending' },
    newValue: { status: 'approved', member_id: member.id, roll_no: member.roll_no, receipt_no: receiptNo },
  });
  await writeAudit(supabase, current, {
    action: 'member_created',
    table: 'members',
    recordId: member.id,
    newValue: { roll_no: member.roll_no, type: data.type, name: member.name, package_id: pkg.id, via: 'online_admission', admission_id: admission.id },
  });

  return NextResponse.json({
    ok: true,
    roll_no: member.roll_no,
    member: { id: member.id, roll_no: member.roll_no, name: member.name },
    admission_id: admission.id,
    fee: receiptNo ? { receipt_no: receiptNo, paid, months: paidMonths } : null,
    welcome,
    warnings,
  });
}

async function reject(
  supabase: ServerClient,
  current: CurrentProfile,
  input: z.infer<typeof rejectSchema>,
): Promise<NextResponse> {
  const reason = emptyToNull(input.reason);

  const { data, error } = await supabase
    .from('admissions_online')
    .update({ status: 'rejected', reject_reason: reason, reviewed_by: current.user.id, reviewed_at: new Date().toISOString() })
    .eq('id', input.id)
    .eq('gym_id', current.gym_id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle();
  if (error) return dbFail(error, 'Could not reject the admission. Please try again.');

  if (!data) {
    // Nothing was updated: it does not exist or somebody handled it already.
    const { data: existing } = await supabase.from('admissions_online').select('status').eq('id', input.id).eq('gym_id', current.gym_id).maybeSingle();
    if (!existing) return fail(404, 'Admission not found.');
    return fail(409, `This admission was already ${(existing as { status: string }).status}.`);
  }

  await writeAudit(supabase, current, {
    action: 'admission_rejected',
    table: 'admissions_online',
    recordId: input.id,
    oldValue: { status: 'pending' },
    newValue: { status: 'rejected', reason },
  });

  return NextResponse.json({ ok: true });
}

export async function PATCH(request: NextRequest): Promise<NextResponse> {
  const auth = await requireStaff();
  if (!auth.ok) return auth.response;
  const { current } = auth;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, 'The request body must be valid JSON.');
  }

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return validationFail(parsed.error);

  const supabase = await createClient();
  return parsed.data.action === 'approve' ? approve(supabase, current, parsed.data) : reject(supabase, current, parsed.data);
}
