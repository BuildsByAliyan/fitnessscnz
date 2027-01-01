/*
 * Server only. The `server-only` 
import below makes the build fail if any client component imports this file,
 * so the service role key (createAdminClient) can never end up in a browser bundle. Browser code uses
 * '@/lib/supabase/client' instead. Nothing in this file logs keys, tokens or cookie values.
 */
import 'server-only';
import { DEMO_COOKIE, demoClient, isDemo } from '@/lib/demo/client';
import { run } from '@/lib/demo/db';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import type { User } from '@supabase/supabase-js';
import type { GymoraSupabaseClient } from '@/lib/supabase/client';
import type { Profile, UserRole } from '@/types/member';

/** The logged-in user together with their gym and role. */
export interface CurrentProfile {
  user: User;
  profile: Profile;
  gym_id: string;
  role: UserRole;
}

/**
 * Session cookie options: SameSite=Lax, Secure in production, site-wide path.
 * HttpOnly stays OFF on purpose: the browser Supabase client reads the session cookie itself (login, realtime and
 * dashboard queries run in the browser), so an HttpOnly cookie would log every browser call out. Every server
 * request still verifies the session with auth.getUser(), never by trusting the cookie alone.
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

const PROFILE_COLUMNS = 'id, gym_id, full_name, role, phone, email, photo_url, is_active, created_at';

function readPublicEnv(): { url: string; anonKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local.',
    );
  }
  return { url, anonKey };
}

/**
 * Supabase client for Server Components, route handlers and server actions.
 * Reads and writes the auth session through Next.js cookies and acts as the logged-in user,
 * so Row Level Security applies.
 */
export async function createClient(): Promise<GymoraSupabaseClient> {
  if (isDemo) {
    const jar = await cookies();
    return demoClient(run, () => jar.get(DEMO_COOKIE)?.value === '1');
  }
  const { url, anonKey } = readPublicEnv();
  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, sessionCookieOptions(options)),
          );
        } catch {
          // Called from a Server Component, where cookies are read-only.
          // Safe to ignore because middleware refreshes the session on every request.
        }
      },
    },
  });
}

/**
 * Admin client using the service role key. It BYPASSES Row Level Security.
 * Server only: use it in route handlers and cron jobs after checking the caller yourself,
 * and always filter by gym_id. The `server-only` import stops client bundles from including it,
 * and the check below throws if it is ever called in the browser anyway.
 */
export function createAdminClient(): GymoraSupabaseClient {
  if (typeof window !== 'undefined') {
    throw new Error('createAdminClient() is server only and must never run in the browser.');
  }

  if (isDemo) return demoClient(run, () => false);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error(
      'Supabase admin access is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.',
    );
  }

  return createSupabaseClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/**
 * Returns the logged-in user with their profile, gym_id and role,
 * or null when nobody is logged in, the profile is missing, or the user is switched off.
 * Cached per request, so calling it in a layout and a page costs one lookup.
 */
export const getCurrentProfile = cache(async (): Promise<CurrentProfile | null> => {
  const supabase = await createClient();

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) return null;

  const { data, error } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', userData.user.id)
    .maybeSingle();

  if (error || !data) return null;

  const profile = data as Profile;
  if (!profile.is_active) return null;

  return { user: userData.user, profile, gym_id: profile.gym_id, role: profile.role };
});
