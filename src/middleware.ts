
import { DEMO_COOKIE, isDemo } from '@/lib/demo/client';
import { FEATURES } from '@/constants/config';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import type { UserRole } from '@/types/member';

/* ------------------------------ Route rules ------------------------------ */

const LOGIN_PATH = '/login';

/** Pages anyone can open without logging in. */
const PUBLIC_PAGES = new Set<string>(['/', '/admission', '/thank-you', LOGIN_PATH]);

/**
 * Public files that must stay reachable without a login: search engine files, the PWA manifest and service
 * worker, and the image folders of /public. The matcher at the bottom already skips them; this list repeats the
 * rule so they stay open even if the matcher changes. Nothing private is here.
 */
const PUBLIC_FILES = new Set<string>(['/robots.txt', '/sitemap.xml', '/manifest.json', '/sw.js', '/favicon.ico', '/.well-known/security.txt']);
const PUBLIC_ASSET_DIRS = ['/icons', '/images', '/brand', '/fonts'];

/** The only public API call: the online admission form posts here. */
const PUBLIC_API_POST = '/api/admissions';

/** First screen after login, per role. */
const ROLE_HOME: Record<UserRole, string> = {
  owner: '/dashboard',
  admin: '/dashboard',
  trainer: '/attendance',
};

/** Trainers only reach attendance and karate. */
const TRAINER_PAGES = ['/attendance', '/karate'];
const TRAINER_API = ['/api/attendance'];

/** Money and configuration: closed to trainers even if the lists above ever grow. */
const MONEY_PAGES = ['/fees', '/expenses', '/reports', '/settings'];
const MONEY_API = ['/api/fees', '/api/expenses', '/api/reports', '/api/settings'];

/** Admins reach everything except settings, reports and expenses (owner only, like the database policies). */
const ADMIN_DENIED_PAGES = ['/settings', '/reports', '/expenses'];
const ADMIN_DENIED_API = ['/api/settings', '/api/reports', '/api/expenses'];

const AUTO_CHECKOUT_PATH = '/api/attendance/auto-checkout';

/* ------------------------------ Helpers ------------------------------ */

type CookieJar = Pick<NextResponse, 'cookies'>;

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function matchesAny(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => matchesPrefix(pathname, prefix));
}

function isCronPath(pathname: string): boolean {
  return pathname.startsWith('/api/cron/') || pathname === AUTO_CHECKOUT_PATH;
}

function isPublicAsset(pathname: string): boolean {
  return PUBLIC_FILES.has(pathname) || matchesAny(pathname, PUBLIC_ASSET_DIRS);
}

/**
 * Session cookie options. SameSite=Lax and Secure (in production) are enforced.
 * HttpOnly stays OFF on purpose: the browser Supabase client reads the session cookie itself (login, realtime,
 * dashboard queries), so an HttpOnly cookie would log every browser call out. The server always verifies the
 * session with getUser(), so a copied cookie is no more useful than the token it holds.
 */
function sessionCookieOptions(options: CookieOptions | undefined): CookieOptions {
  return {
    ...options,
    path: options?.path ?? '/',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    httpOnly: false,
  };
}

/** Constant-time string comparison (no Node crypto, so it runs on the Edge runtime). */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Cron endpoints are open to requests that carry "Authorization: Bearer <CRON_SECRET>". */
function hasValidCronSecret(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get('authorization') ?? '';
  if (!header.startsWith('Bearer ')) return false;
  return safeEqual(header.slice('Bearer '.length), secret);
}

function isRoleAllowed(role: UserRole, pathname: string, isApi: boolean): boolean {
  // Karate switched off (see FEATURES in constants/config): its pages are closed for everybody.
  if (!isApi && !FEATURES.karate && matchesAny(pathname, ['/karate'])) return false;
  if (role === 'owner') return true;
  if (role === 'trainer') {
    if (isApi) {
      return pathname !== AUTO_CHECKOUT_PATH && !matchesAny(pathname, MONEY_API) && matchesAny(pathname, TRAINER_API);
    }
    return !matchesAny(pathname, MONEY_PAGES) && matchesAny(pathname, TRAINER_PAGES);
  }
  // admin: settings, reports and expenses are closed.
  return isApi ? !matchesAny(pathname, ADMIN_DENIED_API) : !matchesAny(pathname, ADMIN_DENIED_PAGES);
}

function isUserRole(value: unknown): value is UserRole {
  return value === 'owner' || value === 'admin' || value === 'trainer';
}

function jsonError(status: number, message: string): NextResponse {
  return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** Copies refreshed auth cookies onto a redirect or error response. */
function copyCookies(from: CookieJar, to: CookieJar): void {
  from.cookies.getAll().forEach((cookie) => to.cookies.set(cookie));
}

function redirectTo(request: NextRequest, pathname: string, params?: Record<string, string>): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = '';
  if (params) {
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  }
  return NextResponse.redirect(url);
}

/* ------------------------------ Middleware ------------------------------ */

export async function middleware(request: NextRequest): Promise<NextResponse> {
  const rawPath = request.nextUrl.pathname;
  // "//api//members/" must be judged like "/api/members": repeated and trailing slashes are removed first.
  const collapsed = rawPath.replace(/\/{2,}/g, '/');
  const pathname = collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
  const isApi = pathname.startsWith('/api/');
  const isPublicPage = PUBLIC_PAGES.has(pathname);
  const isPublicApi = pathname === PUBLIC_API_POST && request.method === 'POST';

  // Public files and generated image routes: no session, nothing to check.
  if (isPublicAsset(pathname)) return NextResponse.next({ request });

  // Cron jobs authenticate with the CRON_SECRET only. A login session never opens them.
  if (isCronPath(pathname)) {
    return hasValidCronSecret(request) ? NextResponse.next({ request }) : jsonError(401, 'Unauthorized.');
  }

  // Cross-site request forgery: a call that changes data must come from this site itself.
  // Browsers always send Origin (or Sec-Fetch-Site) on such calls, so a form on another website is refused.
  if (isApi && !['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    const fetchSite = request.headers.get('sec-fetch-site');
    const origin = request.headers.get('origin');
    let sameOrigin = false;
    if (origin) {
      try {
        sameOrigin = new URL(origin).host === request.nextUrl.host;
      } catch {
        sameOrigin = false;
      }
    } else {
      sameOrigin = fetchSite === 'same-origin' || fetchSite === 'none';
    }
    if (!sameOrigin || fetchSite === 'cross-site') return jsonError(403, 'This request is not allowed.');
  }

  if (isDemo) {
    const signedIn = request.cookies.get(DEMO_COOKIE)?.value === '1';
    if (pathname === LOGIN_PATH && signedIn) return redirectTo(request, '/dashboard');
    if (!FEATURES.karate && pathname.startsWith('/karate')) return redirectTo(request, '/dashboard');
    if (signedIn || isPublicPage || isPublicApi || pathname === '/api/demo' || isPublicAsset(pathname)) return NextResponse.next({ request });
    return isApi ? jsonError(401, 'Please log in to continue.') : redirectTo(request, LOGIN_PATH, { next: pathname });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    if (isPublicPage || isPublicApi) return NextResponse.next({ request });
    return isApi ? jsonError(503, 'Server is not configured.') : redirectTo(request, LOGIN_PATH);
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers?: Record<string, string>) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, sessionCookieOptions(options)),
        );
        if (headers) {
          Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
        }
      },
    },
  });

  // Validates the session with Supabase and refreshes the cookies when needed.
  let userId: string | null = null;
  try {
    const { data } = await supabase.auth.getUser();
    userId = data.user?.id ?? null;
  } catch {
    userId = null;
  }

  /* ----- Logged out ----- */
  if (!userId) {
    if (isPublicPage || isPublicApi) return response;
    if (isApi) return jsonError(401, 'Please log in to continue.');
    const next = `${pathname}${request.nextUrl.search}`;
    const redirect = redirectTo(request, LOGIN_PATH, { next });
    copyCookies(response, redirect);
    return redirect;
  }

  /* ----- Logged in, public page: nothing to guard, except /login ----- */
  const needsProfile = !(isPublicPage && pathname !== LOGIN_PATH) && !isPublicApi;
  if (!needsProfile) return response;

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', userId)
    .maybeSingle();

  if (profileError) {
    if (isApi) return jsonError(503, 'Could not verify your account. Please try again.');
    // Let public pages load; protected pages go back to login with a retry hint.
    if (isPublicPage) return response;
    const redirect = redirectTo(request, LOGIN_PATH, { error: 'unavailable' });
    copyCookies(response, redirect);
    return redirect;
  }

  const role: unknown = profile?.role;
  if (!profile || profile.is_active !== true || !isUserRole(role)) {
    // Signed in to Supabase but has no active Gymora profile: end the session.
    await supabase.auth.signOut();
    if (isApi) {
      const denied = jsonError(403, 'Your account has no access to this gym.');
      copyCookies(response, denied);
      return denied;
    }
    const redirect = redirectTo(request, LOGIN_PATH, { error: 'no_access' });
    copyCookies(response, redirect);
    return redirect;
  }

  // A logged-in user opening /login goes straight to their home screen.
  if (pathname === LOGIN_PATH) {
    const redirect = redirectTo(request, ROLE_HOME[role]);
    copyCookies(response, redirect);
    return redirect;
  }

  if (!isRoleAllowed(role, pathname, isApi)) {
    if (isApi) {
      const denied = jsonError(403, 'You do not have permission to do this.');
      copyCookies(response, denied);
      return denied;
    }
    const redirect = redirectTo(request, ROLE_HOME[role]);
    copyCookies(response, redirect);
    return redirect;
  }

  return response;
}

/**
 * Runs on pages and API routes. Skips Next.js internals and the public files listed in PUBLIC_FILES and
 * PUBLIC_ASSET_DIRS. Only these exact names are skipped (no "anything ending in .png" rule), so a page or API
 * path can never slip past the guard by its file extension.
 */
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico$|robots\\.txt$|sitemap\\.xml$|manifest\\.json$|sw\\.js$|icons/|brand/|images/|fonts/).*)',
  ],
};
