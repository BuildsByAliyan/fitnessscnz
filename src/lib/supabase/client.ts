
import { DEMO_COOKIE, demoClient, isDemo } from '@/lib/demo/client';
import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Supabase client type used across Gymora.
 * Row types live in src/types and are applied explicitly at each query.
 */
export type GymoraSupabaseClient = SupabaseClient;

let browserClient: GymoraSupabaseClient | undefined;

/** True when the Supabase address and the public key are set (in .env.local, or in the Vercel settings). */
export function isSupabaseConfigured(): boolean {
  return isDemo || Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

/**
 * Browser Supabase client (singleton).
 * Safe to call from any client component or hook: every call returns the same instance,
 * so the auth session and realtime channels are shared.
 * Uses only the public anon key. Row Level Security protects the data.
 */
export function createClient(): GymoraSupabaseClient {
  if (browserClient) return browserClient;

  // NEXT_PUBLIC_ variables must be read with their literal names so Next.js can inline them.
  if (isDemo) {
    browserClient = demoClient(
      async (q) => (await fetch('/api/demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q) })).json(),
      () => typeof document !== 'undefined' && document.cookie.includes(`${DEMO_COOKIE}=1`),
    );
    return browserClient!;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local.',
    );
  }

  browserClient = createBrowserClient(url, anonKey);
  return browserClient;
}
