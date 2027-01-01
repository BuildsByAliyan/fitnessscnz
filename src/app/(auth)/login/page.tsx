'use client';

import { isSupabaseConfigured } from '@/lib/supabase/client';
import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { animate, motion, useReducedMotion } from 'framer-motion';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, Check, Eye, EyeOff, Lock, Mail } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Logo, PoweredByGymora } from '@/components/ui/Logo';
import { useAuth } from '@/hooks/useAuth';
import { t } from '@/constants/translations';
import type { UserRole } from '@/types/member';

/* ------------------------------ Constants ------------------------------ */

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];
const REMEMBER_EMAIL_KEY = 'gymora_login_email';
/** The message useAuth returns for a wrong email or password, so it can be replaced by the friendlier dictionary text. */
const WRONG_CREDENTIALS_MESSAGE = 'Incorrect email or password.';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Same first screen per role as src/middleware.ts. */
const ROLE_HOME: Record<UserRole, string> = {
  owner: '/dashboard',
  admin: '/dashboard',
  trainer: '/attendance',
};

/* ------------------------------ Screen copy ------------------------------ */
/* Only text that has no key in the shared dictionary lives here. Everything else uses t('auth.*'). */

const COPY = {
  eyebrow: 'Staff login',
  remember: 'Remember my email',
  showPassword: 'Show password',
  hidePassword: 'Hide password',
  emailInvalid: 'Enter a valid email address',
  noAccess: 'Your account has no access to this gym. Please contact the owner.',
  unavailable: 'We could not verify your account. Please log in again.',
  brandText: 'Members, fees, QR attendance and profit in one calm, fast dashboard.',
  stats: [
    { value: 12, label: 'months of fees tracked per member' },
    { value: 24, label: 'hours open, every day of the week' },
    { value: 1, label: 'scan to check in and check out' },
  ],
} as const;

/* ------------------------------ Helpers ------------------------------ */

/** Only same-site paths are followed after login, never another host. */
function safeNextPath(raw: string | null): string | null {
  if (!raw) return null;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null;
  if (raw === '/login' || raw.startsWith('/login?') || raw.startsWith('/login/')) return null;
  return raw;
}

function CountUp({ to }: { to: number }) {
  const reduceMotion = useReducedMotion();
  const [value, setValue] = useState<number>(reduceMotion ? to : 0);

  useEffect(() => {
    if (reduceMotion) {
      setValue(to);
      return;
    }
    const controls = animate(0, to, {
      duration: 1.4,
      delay: 0.5,
      ease: EASE_OUT_EXPO,
      onUpdate: (latest) => setValue(Math.round(latest)),
    });
    return () => controls.stop();
  }, [to, reduceMotion]);

  return <span className="font-mono tabular-nums">{value}</span>;
}

/* ------------------------------ Brand panel ------------------------------ */

function BrandPanel() {
  const reduceMotion = useReducedMotion();

  const lines = [t('site.hero.line1'), t('site.hero.line2'), t('site.hero.line3')];

  return (
    <aside className="surface-dark relative hidden min-h-dvh flex-col justify-between overflow-hidden bg-near-black p-12 text-white lg:flex xl:p-16">
      {/* Lime glow, decorative */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-40 -left-32 size-[34rem] rounded-full bg-accent/20 blur-3xl animate-pulse-lime"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-40 -top-40 size-[26rem] rounded-full bg-accent/10 blur-3xl"
      />

      <div className="relative">
        <Logo variant="lockup-full" size="lg" priority />
      </div>

      <div className="relative max-w-xl">
        <h2 className="text-balance text-5xl font-semibold leading-[1.05] tracking-display xl:text-6xl">
          {lines.map((line, index) => (
            <span key={line} className="block overflow-hidden pb-1">
              <motion.span
                className="block"
                initial={reduceMotion ? false : { y: '110%' }}
                animate={{ y: 0 }}
                transition={{ duration: 0.8, delay: 0.1 + index * 0.1, ease: EASE_OUT_EXPO }}
              >
                {line}
              </motion.span>
            </span>
          ))}
        </h2>
        <motion.p
          className="mt-6 max-w-md text-lg text-muted"
          initial={reduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, delay: 0.5, ease: EASE_OUT_EXPO }}
        >
          {COPY.brandText}
        </motion.p>
      </div>

      <ul className="relative grid grid-cols-3 gap-3">
        {COPY.stats.map((stat, index) => (
          <motion.li
            key={stat.label}
            className="rounded-card bg-tile p-5"
            initial={reduceMotion ? false : { opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.6, delay: 0.6 + index * 0.08, ease: EASE_OUT_EXPO }}
          >
            <p className="text-4xl font-semibold leading-none tracking-display text-accent xl:text-5xl">
              <CountUp to={stat.value} />
            </p>
            <p className="mt-3 text-[13px] leading-snug text-muted">{stat.label}</p>
          </motion.li>
        ))}
      </ul>
    </aside>
  );
}

/* ------------------------------ Form ------------------------------ */

interface LoginValues {
  email: string;
  password: string;
}

function Banner({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-input border border-danger/50 bg-danger/10 px-4 py-3 text-sm text-danger"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 leading-snug">{children}</p>
    </div>
  );
}

/**
 * Only for a DEMO site: when these two are set in the environment, the login page shows a demo login with a button
 * that fills it in. Leave them empty on the real site. They are public by design (they are in the page).
 */
const DEMO_EMAIL = 'demo@fitnessscnz.com';
const DEMO_PASSWORD = 'Scnz767520Gym';

function LoginView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const reduceMotion = useReducedMotion();
  const { signIn } = useAuth();

  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [rememberEmail, setRememberEmail] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [redirecting, setRedirecting] = useState<boolean>(false);

  const schema = useMemo(
    () =>
      z.object({
        email: z
          .string()
          .trim()
          .min(1, t('states.required'))
          .refine((value) => EMAIL_PATTERN.test(value), COPY.emailInvalid),
        password: z.string().min(1, t('states.required')),
      }),
    [],
  );

  const {
    register,
    handleSubmit,
    setFocus,
    setValue,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  });

  // Restore the remembered email, if any, and put the cursor in the first empty field.
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(REMEMBER_EMAIL_KEY);
    } catch {
      // Storage can be blocked; the form simply starts empty.
    }
    if (saved) {
      setValue('email', saved);
      setRememberEmail(true);
    }
    setFocus(saved || getValues('email') ? 'password' : 'email');
  }, [setValue, setFocus, getValues]);

  // Message passed by the middleware or by an expired session.
  const urlMessage = useMemo<string | null>(() => {
    const code = searchParams.get('error');
    if (code === 'no_access') return COPY.noAccess;
    if (code === 'unavailable') return COPY.unavailable;
    if (code === 'expired') return t('auth.sessionExpired');
    return null;
  }, [searchParams]);

  const busy = isSubmitting || redirecting;
  const shownError = formError ?? urlMessage;

  const onSubmit = async (values: LoginValues): Promise<void> => {
    setFormError(null);
    const result = await signIn(values.email, values.password);

    if (!result.ok) {
      setFormError(result.error === WRONG_CREDENTIALS_MESSAGE ? t('auth.invalid') : result.error);
      setFocus('password');
      return;
    }

    try {
      if (rememberEmail) window.localStorage.setItem(REMEMBER_EMAIL_KEY, values.email.trim());
      else window.localStorage.removeItem(REMEMBER_EMAIL_KEY);
    } catch {
      // Ignore blocked storage.
    }

    setRedirecting(true);
    router.replace(safeNextPath(searchParams.get('next')) ?? ROLE_HOME[result.role]);
    router.refresh();
  };

  return (
    <div className="grid min-h-dvh bg-bg text-text lg:grid-cols-[1.1fr_1fr]">
      <BrandPanel />

      <main id="main-content" className="flex min-h-dvh flex-col px-5 py-6 sm:px-10">
        <div className="flex items-center lg:hidden">
          <Logo variant="lockup" size="md" priority />
        </div>

        <div className="flex flex-1 items-center justify-center py-10">
          <motion.div
            className="w-full max-w-md"
            initial={reduceMotion ? false : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: EASE_OUT_EXPO }}
          >
            <p className="font-mono text-sm uppercase tracking-[0.2em] text-accent">{COPY.eyebrow}</p>
            <h1 className="mt-3 text-balance text-4xl font-semibold tracking-display sm:text-5xl">{t('auth.title')}</h1>
            <p className="mt-3 text-base text-muted">{t('auth.subtitle')}</p>

            {!isSupabaseConfigured() ? (
              <div role="alert" className="mt-6 rounded-2xl border border-warning/50 bg-warning/10 p-4 text-sm">
                <p className="font-semibold">Setup needed: the database keys are missing</p>
                <p className="mt-1 text-[13px] text-muted">
                  On this computer: run <span className="font-mono text-text">npm run setup</span>, fill the three Supabase values in the
                  new <span className="font-mono text-text">.env.local</span> file, then restart with{' '}
                  <span className="font-mono text-text">npm run dev</span>. On Vercel: add the same values under Settings,
                  Environment Variables, then redeploy.
                </p>
              </div>
            ) : null}

            {DEMO_EMAIL && DEMO_PASSWORD ? (
              <div className="mt-6 rounded-2xl border border-accent/40 bg-accent/10 p-4">
                <p className="text-sm font-semibold">Demo login (sample data, safe to explore)</p>
                <p className="mt-1 break-all text-[13px] text-muted">
                  Email: <span className="font-mono text-text">{DEMO_EMAIL}</span>
                  <br />
                  Password: <span className="font-mono text-text">{DEMO_PASSWORD}</span>
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  arrow={false}
                  magnetic={false}
                  className="mt-3"
                  onClick={() => {
                    setValue('email', DEMO_EMAIL, { shouldValidate: true });
                    setValue('password', DEMO_PASSWORD, { shouldValidate: true });
                  }}
                >
                  Fill the demo login
                </Button>
              </div>
            ) : null}

            <form onSubmit={handleSubmit(onSubmit)} noValidate className="mt-8 flex flex-col gap-4">
              {shownError && <Banner>{shownError}</Banner>}

              <Input
                label={t('auth.email')}
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                leftIcon={<Mail className="size-5" aria-hidden="true" />}
                error={errors.email?.message}
                disabled={busy}
                {...register('email', { onChange: () => setFormError(null) })}
              />

              <Input
                label={t('auth.password')}
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                leftIcon={<Lock className="size-5" aria-hidden="true" />}
                error={errors.password?.message}
                disabled={busy}
                rightSlot={
                  <button suppressHydrationWarning
                    type="button"
                    onClick={() => setShowPassword((previous) => !previous)}
                    aria-label={showPassword ? COPY.hidePassword : COPY.showPassword}
                    aria-pressed={showPassword}
                    className="inline-flex size-10 items-center justify-center rounded-full text-muted transition-colors duration-300 ease-out-expo hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {showPassword ? (
                      <EyeOff className="size-5" aria-hidden="true" />
                    ) : (
                      <Eye className="size-5" aria-hidden="true" />
                    )}
                  </button>
                }
                {...register('password', { onChange: () => setFormError(null) })}
              />

              <label className="inline-flex w-fit cursor-pointer select-none items-center gap-3 text-sm text-muted">
                <input suppressHydrationWarning
                  type="checkbox"
                  className="peer sr-only"
                  checked={rememberEmail}
                  onChange={(event) => setRememberEmail(event.target.checked)}
                />
                <span
                  aria-hidden="true"
                  className="flex size-5 items-center justify-center rounded-md border border-border/70 bg-tile text-accent-ink transition-colors duration-300 ease-out-expo peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent [&>svg]:opacity-0 peer-checked:[&>svg]:opacity-100"
                >
                  <Check className="size-3.5" strokeWidth={3} />
                </span>
                {COPY.remember}
              </label>

              <Button type="submit" size="lg" fullWidth loading={busy} className="mt-2">
                {busy ? t('auth.signingIn') : t('auth.signIn')}
              </Button>
            </form>
          </motion.div>
        </div>

        <div className="flex justify-center">
          <PoweredByGymora />
        </div>
      </main>
    </div>
  );
}

/* ------------------------------ Page ------------------------------ */

function LoginFallback() {
  return (
    <div className="grid min-h-dvh bg-bg lg:grid-cols-[1.1fr_1fr]" aria-busy="true">
      <div className="skeleton hidden rounded-none lg:block" />
      <div className="flex items-center justify-center px-5">
        <div className="flex w-full max-w-md flex-col gap-4">
          <div className="skeleton h-12 w-3/4" />
          <div className="skeleton h-5 w-1/2" />
          <div className="skeleton mt-6 h-14 w-full" />
          <div className="skeleton h-14 w-full" />
          <div className="skeleton h-14 w-full rounded-full" />
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  // This is a client page, so it cannot export `metadata`. React 19 moves <title> and <meta> into <head>,
  // which keeps the login page out of search results (robots.txt blocks it as well).
  // useSearchParams needs a Suspense boundary so the page can still build.
  return (
    <>
      <title>Log in</title>
      <meta name="robots" content="noindex, nofollow" />
      <Suspense fallback={<LoginFallback />}>
        <LoginView />
      </Suspense>
    </>
  );
}
