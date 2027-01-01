import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { recordScan } from '@/lib/attendance';
import { parseScannedCode, type ScanParseFailure } from '@/lib/qr';
import { createClient, getCurrentProfile } from '@/lib/supabase/server';
import type { GymoraSupabaseClient } from '@/lib/supabase/client';
import { scanRequestSchema, type NotFoundResult, type ScanResult } from '@/types/attendance';
import type { UserRole } from '@/types/member';

/*
 * Scan endpoint
 *   POST /api/attendance/scan   { code, method, direction? }
 *
 * `code` is the text of a member card QR (GYMORA:<gym-slug>:<roll>) or a typed or USB-scanned roll number.
 * The route checks the login and role, rate limits the caller, makes sure the card belongs to this gym and then
 * calls the database function record_scan (through lib/attendance.recordScan). The function toggles check-in and
 * check-out, ignores double scans and handles unpaid and inactive members.
 *
 * Every scan the database understands answers 200 with a ScanResult (checked_in, checked_out, ignored_double_scan,
 * blocked_unpaid, blocked_inactive, not_found) so the kiosk can always draw a result card. The result carries what the
 * kiosk shows: the member snapshot (fees pending, expiry), the duration of a check-out and `visit_date`.
 *
 * Midnight rules (the gym is open until 1 AM) live in record_scan, not here: a visit belongs to the Asia/Karachi day it
 * STARTED, so a check-in at 23:50 and a check-out at 00:20 is one visit of 30 minutes. This route never re-calculates it.
 * Real errors answer { error } with 401, 403, 422, 429 or 500.
 * `direction` ("in" or "out") only matters when two-scanner mode is switched on in settings.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/* ------------------------------ Settings ------------------------------ */

const SCAN_ROLES: readonly UserRole[] = ['owner', 'admin', 'trainer'];

/** One person can scan at most this many cards per window. A busy gate scans a card every second or two at most. */
const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_PRUNE_AT = 500;

/** The gym slug almost never changes, so it is remembered for a few minutes. */
const SLUG_TTL_MS = 5 * 60_000;
const SLUG_CACHE_MAX = 200;

const bodySchema = scanRequestSchema.extend({
  direction: z.enum(['in', 'out']).optional(),
});

/** A check-in or check-out answers with the calendar day the visit started, so a check-out after midnight shows the right day. */
function withVisitDate(result: ScanResult): ScanResult {
  if (result.status !== 'checked_in' && result.status !== 'checked_out') return result;
  return { ...result, visit_date: result.visit_date ?? result.record.date };
}

/* ------------------------------ Response helpers ------------------------------ */

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

function fail(status: number, error: string, headers?: Record<string, string>): NextResponse {
  return NextResponse.json({ error }, { status, headers: { ...NO_STORE, ...headers } });
}

async function readJson(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

/* ------------------------------ Rate limit ------------------------------ */

/*
 * Sliding window per user, kept in memory. On a serverless host every instance counts on its own, so this is a
 * safety net against a stuck scanner or a script, not an exact quota. The database double-scan guard does the rest.
 */
const scanTimes = new Map<string, number[]>();

/** Returns 0 when the scan may go ahead, otherwise the seconds to wait. */
function checkRateLimit(userId: string, now: number): number {
  const windowStart = now - RATE_LIMIT_WINDOW_MS;
  const recent = (scanTimes.get(userId) ?? []).filter((time) => time > windowStart);

  if (recent.length >= RATE_LIMIT_MAX) {
    scanTimes.set(userId, recent);
    const oldest = recent[0] ?? now;
    return Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
  }

  recent.push(now);
  scanTimes.set(userId, recent);

  if (scanTimes.size > RATE_LIMIT_PRUNE_AT) {
    for (const [key, times] of scanTimes) {
      if ((times[times.length - 1] ?? 0) <= windowStart) scanTimes.delete(key);
    }
  }
  return 0;
}

/* ------------------------------ Gym slug ------------------------------ */

const slugCache = new Map<string, { slug: string; expires: number }>();

/** Slug of the gym of the logged-in user, or null when it cannot be read. */
async function loadGymSlug(supabase: GymoraSupabaseClient, gymId: string, now: number): Promise<string | null> {
  const cached = slugCache.get(gymId);
  if (cached && cached.expires > now) return cached.slug;

  const { data, error } = await supabase.from('gyms').select('slug').eq('id', gymId).maybeSingle();
  if (error || !data) return null;

  const slug = typeof (data as { slug?: unknown }).slug === 'string' ? (data as { slug: string }).slug : null;
  if (!slug) return null;

  if (slugCache.size >= SLUG_CACHE_MAX) slugCache.clear();
  slugCache.set(gymId, { slug, expires: now + SLUG_TTL_MS });
  return slug;
}

/* ------------------------------ Unreadable cards ------------------------------ */

const UNREADABLE_MESSAGE: Record<ScanParseFailure, string> = {
  empty: 'Card not recognised.',
  too_long: 'Card not recognised.',
  invalid: 'Card not recognised.',
  wrong_gym: 'This card belongs to another gym.',
};

/** A card that cannot be read never reaches the database. It gets the same red "not found" result. */
function unreadableCard(code: string, reason: ScanParseFailure): NotFoundResult {
  return {
    status: 'not_found',
    message: UNREADABLE_MESSAGE[reason],
    scanned_at: new Date().toISOString(),
    code: code.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100),
  };
}

/* ------------------------------ POST ------------------------------ */

export async function POST(request: NextRequest): Promise<NextResponse> {
  const current = await getCurrentProfile();
  if (!current) return fail(401, 'Please log in again.');
  if (!SCAN_ROLES.includes(current.role)) return fail(403, 'You do not have permission to scan cards.');

  const now = Date.now();
  const waitSeconds = checkRateLimit(current.user.id, now);
  if (waitSeconds > 0) {
    return fail(429, 'Too many scans. Please wait a moment and try again.', { 'Retry-After': String(waitSeconds) });
  }

  const body = await readJson(request);
  if (typeof body !== 'object' || body === null) return fail(422, 'Send a valid scan request.');

  const parsedBody = bodySchema.safeParse(body);
  if (!parsedBody.success) {
    return fail(422, parsedBody.error.issues[0]?.message ?? 'Scan a card or enter a roll number');
  }
  const { code, method, direction } = parsedBody.data;

  try {
    const supabase = await createClient();

    // The database only looks at the roll number, so the gym on the card must be checked here.
    const gymSlug = await loadGymSlug(supabase, current.gym_id, now);
    if (!gymSlug) return fail(500, 'Could not check the card. Please try again.');

    const parsedCode = parseScannedCode(code, gymSlug);
    if (!parsedCode.ok) {
      return NextResponse.json(unreadableCard(code, parsedCode.reason), { status: 200, headers: NO_STORE });
    }

    const result = await recordScan(supabase, {
      gymId: current.gym_id,
      code: parsedCode.rollNo,
      method,
      userId: current.user.id,
      direction: direction ?? null,
    });

    return NextResponse.json(withVisitDate(result), { status: 200, headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('do not have access')) return fail(403, 'You do not have permission to scan cards.');
    console.error('[attendance/scan] scan failed:', message);
    return fail(500, 'Scan failed. Please try again.');
  }
}
