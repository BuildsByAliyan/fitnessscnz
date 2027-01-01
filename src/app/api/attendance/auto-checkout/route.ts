import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/server';

/*
 * Auto check-out job
 *   GET or POST /api/attendance/auto-checkout                        (Authorization: Bearer <CRON_SECRET>)
 *   GET or POST /api/attendance/auto-checkout?closing_time=HH:MM     one-off closing time, handy for testing
 *
 * The gym closes at 1:00 AM. Visits that are still open at 01:00 (settings.auto_checkout_time) are closed by this job.
 * 01:00 is on the NEXT calendar day for everybody who came in during the evening session. For every gym the route
 * calls the database function auto_checkout_open_visits, which works out the closing moment per visit:
 *   - a visit that started at 23:50 on Monday is closed at 01:00 on Tuesday, never at 01:00 on Monday;
 *   - a visit that is still inside before its closing moment is left alone;
 *   - every open visit of an earlier day is closed, because its closing moment has long passed.
 * Closed visits get check_out_time = closing moment, auto_checkout = true and a duration measured from the check-in.
 * Running the job again changes nothing, because only open visits are touched.
 *
 * Schedule (vercel.json, Vercel cron runs in UTC and Karachi is UTC+5): '5 20 * * *' = 01:05 Karachi time, five
 * minutes after the 01:00 closing moment. The ?closing_time=HH:MM override follows the same rule: a time that is
 * earlier on the clock than the evening start (16:00) means the next day, so ?closing_time=00:30 is half past
 * midnight after the visit started.
 *
 * The answer is { ok, closed, gyms, errors } where `closed` is the number of visits closed in total.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const CLOSING_TIME_PATTERN = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/* ------------------------------ Helpers ------------------------------ */

function json(status: number, body: Record<string, unknown>): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** True when the request carries "Authorization: Bearer <CRON_SECRET>" (constant-time comparison). */
function hasValidCronSecret(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const header = request.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return false;

  const given = Buffer.from(header.slice('Bearer '.length));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

interface GymRow {
  id: string;
  name: string | null;
}

interface GymOutcome {
  gym_id: string;
  gym_name: string;
  closed: number;
}

interface GymFailure {
  gym_id: string;
  gym_name: string;
  error: string;
}

/* ------------------------------ Handler ------------------------------ */

async function run(request: NextRequest): Promise<NextResponse> {
  if (!hasValidCronSecret(request)) return json(401, { error: 'Unauthorized.' });

  const closingParam = request.nextUrl.searchParams.get('closing_time');
  if (closingParam !== null && !CLOSING_TIME_PATTERN.test(closingParam)) {
    return json(422, { error: 'closing_time must look like 01:00 (24 hour HH:MM).' });
  }

  let supabase: ReturnType<typeof createAdminClient>;
  try {
    supabase = createAdminClient();
  } catch (error) {
    console.error('[attendance/auto-checkout] admin client unavailable:', error instanceof Error ? error.message : error);
    return json(500, { error: 'Server is not configured.' });
  }

  const { data: gymData, error: gymError } = await supabase.from('gyms').select('id, name');
  if (gymError) {
    console.error('[attendance/auto-checkout] could not load gyms:', gymError.message);
    return json(500, { error: 'Could not load gyms.' });
  }

  const gyms = (gymData ?? []) as GymRow[];
  const outcomes: GymOutcome[] = [];
  const failures: GymFailure[] = [];

  // One gym after the other: each call is a single set-based update, and a failing gym must not stop the rest.
  for (const gym of gyms) {
    const gymName = gym.name ?? gym.id;
    const { data, error } = await supabase.rpc('auto_checkout_open_visits', {
      p_gym_id: gym.id,
      p_closing_time: closingParam,
    });

    if (error) {
      console.error(`[attendance/auto-checkout] gym ${gym.id} failed:`, error.message);
      failures.push({ gym_id: gym.id, gym_name: gymName, error: 'Auto check-out failed for this gym.' });
      continue;
    }

    outcomes.push({ gym_id: gym.id, gym_name: gymName, closed: typeof data === 'number' ? data : 0 });
  }

  const closed = outcomes.reduce((sum, outcome) => sum + outcome.closed, 0);
  const everyGymFailed = gyms.length > 0 && outcomes.length === 0;

  return json(everyGymFailed ? 500 : 200, {
    ok: !everyGymFailed,
    closed,
    gyms: outcomes,
    errors: failures,
  });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  return run(request);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return run(request);
}
