'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import type { Gym, Profile, UserRole } from '@/types/member';

const PROFILE_COLUMNS = 'id, gym_id, full_name, role, phone, email, photo_url, is_active, created_at';
const GYM_COLUMNS =
  'id, slug, name, tagline, logo_url, accent_color, phone, whatsapp, address, city, facebook_url, map_url, timezone, plan, created_at';

interface Account {
  profile: Profile;
  gym: Gym;
}

/** Where the session is right now: still checking, nobody logged in, or logged in with a role. */
export type AuthStatus = 'loading' | 'signed-out' | 'signed-in';

export type SignInResult = { ok: true; role: UserRole } | { ok: false; error: string };
export type SignOutResult = { ok: true } | { ok: false; error: string };

export interface UseAuthResult {
  status: AuthStatus;
  user: User | null;
  profile: Profile | null;
  role: UserRole | null;
  gym: Gym | null;
  /** True until the first session check (and profile lookup) has finished. */
  loading: boolean;
  error: string | null;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  signOut: () => Promise<SignOutResult>;
  /** Reloads the profile and gym, for example after the owner edits gym branding. */
  refresh: () => Promise<void>;
}

const NETWORK_MESSAGE = 'Could not reach the server. Check your internet connection.';

function isNetworkFailure(message: string, status?: number): boolean {
  return status === 0 || /network|fetch|load failed|timeout|timed out/i.test(message);
}

function friendlyAuthError(message: string, status?: number): string {
  if (status === 429) return 'Too many attempts. Please wait a minute and try again.';
  if (/invalid login credentials/i.test(message)) return 'Incorrect email or password.';
  if (/email not confirmed/i.test(message)) return 'Your email is not confirmed yet. Please contact the gym owner.';
  if (isNetworkFailure(message, status)) return NETWORK_MESSAGE;
  return 'Could not log in. Please try again.';
}

/** Turns anything thrown while loading the account into one short, friendly sentence. */
function friendlyLoadError(caught: unknown, fallback: string): string {
  if (!(caught instanceof Error)) return fallback;
  return isNetworkFailure(caught.message) ? NETWORK_MESSAGE : caught.message || fallback;
}

/**
 * Auth state for client components: the Supabase user, their profile (role) and their gym.
 * Listens to auth changes, so login, logout and token refresh in another tab are picked up.
 */
export function useAuth(): UseAuthResult {
  const [user, setUser] = useState<User | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef<boolean>(true);
  /** One lookup per user at a time, so the auth listener and signIn never fetch twice. */
  const lookupRef = useRef<{ userId: string; promise: Promise<Account | null> } | null>(null);

  const fetchAccount = useCallback(async (userId: string): Promise<Account | null> => {
    const supabase = createClient();

    const { data: profileData, error: profileError } = await supabase
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .eq('id', userId)
      .maybeSingle();

    if (profileError) {
      throw new Error(
        isNetworkFailure(profileError.message) ? NETWORK_MESSAGE : 'Could not load your profile. Please try again.',
      );
    }
    if (!profileData) return null;

    const profile = profileData as Profile;
    if (!profile.is_active) return null;

    const { data: gymData, error: gymError } = await supabase
      .from('gyms')
      .select(GYM_COLUMNS)
      .eq('id', profile.gym_id)
      .maybeSingle();

    if (gymError || !gymData) {
      throw new Error(
        gymError && isNetworkFailure(gymError.message) ? NETWORK_MESSAGE : 'Could not load your gym. Please try again.',
      );
    }

    return { profile, gym: gymData as Gym };
  }, []);

  const ensureAccount = useCallback(
    (userId: string, force = false): Promise<Account | null> => {
      const current = lookupRef.current;
      if (!force && current && current.userId === userId) return current.promise;

      const promise = fetchAccount(userId);
      lookupRef.current = { userId, promise };
      // A failed lookup must not stay cached, otherwise a retry would return the same failure.
      promise.catch(() => {
        if (lookupRef.current?.promise === promise) lookupRef.current = null;
      });
      return promise;
    },
    [fetchAccount],
  );

  const applySession = useCallback(
    async (sessionUser: User | null): Promise<void> => {
      if (!sessionUser) {
        lookupRef.current = null;
        if (!mountedRef.current) return;
        setUser(null);
        setAccount(null);
        setError(null);
        setLoading(false);
        return;
      }

      if (mountedRef.current) setUser(sessionUser);

      try {
        const result = await ensureAccount(sessionUser.id);
        if (!mountedRef.current) return;
        setAccount(result);
        setError(result ? null : 'Your account has no access to this gym.');
      } catch (caught) {
        if (!mountedRef.current) return;
        setAccount(null);
        setError(friendlyLoadError(caught, 'Could not load your account.'));
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    },
    [ensureAccount],
  );

  useEffect(() => {
    mountedRef.current = true;
    // Keys missing: do not crash. The login page explains what to do.
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return () => {
        mountedRef.current = false;
      };
    }
    const supabase = createClient();

    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      // Do not call Supabase inside this callback directly: defer to avoid auth lock deadlocks.
      setTimeout(() => {
        void applySession(session?.user ?? null);
      }, 0);
    });

    return () => {
      mountedRef.current = false;
      data.subscription.unsubscribe();
    };
  }, [applySession]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<SignInResult> => {
      if (!isSupabaseConfigured()) return { ok: false, error: 'The database keys are missing. See the setup note above the form.' };
      const supabase = createClient();
      setError(null);

      let data: Awaited<ReturnType<typeof supabase.auth.signInWithPassword>>['data'];
      let signInError: Awaited<ReturnType<typeof supabase.auth.signInWithPassword>>['error'];
      try {
        ({ data, error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        }));
      } catch {
        // The request itself failed (offline, DNS, blocked): there is no Supabase error object.
        setError(NETWORK_MESSAGE);
        return { ok: false, error: NETWORK_MESSAGE };
      }

      if (signInError || !data.user) {
        const message = friendlyAuthError(signInError?.message ?? '', signInError?.status);
        setError(message);
        return { ok: false, error: message };
      }

      try {
        const result = await ensureAccount(data.user.id, true);
        if (!result) {
          await supabase.auth.signOut();
          const message = 'Your account has no access to this gym. Please contact the owner.';
          setError(message);
          return { ok: false, error: message };
        }
        if (mountedRef.current) {
          setUser(data.user);
          setAccount(result);
          setLoading(false);
        }
        return { ok: true, role: result.profile.role };
      } catch (caught) {
        const message = friendlyLoadError(caught, 'Could not load your account.');
        setError(message);
        return { ok: false, error: message };
      }
    },
    [ensureAccount],
  );

  const signOut = useCallback(async (): Promise<SignOutResult> => {
    const supabase = createClient();
    let signOutFailed = false;
    try {
      const { error: signOutError } = await supabase.auth.signOut();
      signOutFailed = signOutError !== null;
    } catch {
      signOutFailed = true;
    }
    if (signOutFailed) {
      const message = 'Could not log out. Please try again.';
      if (mountedRef.current) setError(message);
      return { ok: false, error: message };
    }
    lookupRef.current = null;
    if (mountedRef.current) {
      setUser(null);
      setAccount(null);
      setError(null);
    }
    return { ok: true };
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    if (!user) return;
    try {
      const result = await ensureAccount(user.id, true);
      if (mountedRef.current) {
        setAccount(result);
        setError(null);
      }
    } catch (caught) {
      if (mountedRef.current) {
        setError(friendlyLoadError(caught, 'Could not refresh your account.'));
      }
    }
  }, [user, ensureAccount]);

  const status: AuthStatus = loading ? 'loading' : account ? 'signed-in' : 'signed-out';

  return {
    status,
    user,
    profile: account?.profile ?? null,
    role: account?.profile.role ?? null,
    gym: account?.gym ?? null,
    loading,
    error,
    signIn,
    signOut,
    refresh,
  };
}
