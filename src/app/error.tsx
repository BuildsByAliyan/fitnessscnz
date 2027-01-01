'use client';

import { Button } from '@/components/ui/Button';
import { Logo } from '@/components/ui/Logo';

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/**
 * Error boundary for every page. The visitor never sees the real error message or a stack trace: only a
 * friendly text and, when Next.js provides one, a short reference code that matches the server log.
 * Nothing is logged from here.
 */
export default function ErrorPage({ error, reset }: ErrorPageProps) {
  return (
    <main
      id="main"
      className="relative isolate flex min-h-[70svh] items-center justify-center overflow-hidden px-6 py-16 text-text"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[28rem] w-[28rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/10 blur-[120px]"
      />

      <div className="flex w-full max-w-lg flex-col items-center gap-8 text-center">
        <Logo variant="mark" size="lg" />

        <div role="alert" className="flex flex-col gap-3">
          <p className="font-mono text-sm uppercase tracking-[0.2em] text-accent">Something went wrong</p>
          <h1 className="text-balance text-[clamp(2rem,5vw,3.25rem)] font-semibold leading-[1.05] tracking-display">
            We hit an unexpected problem
          </h1>
          <p className="text-pretty text-base text-muted sm:text-lg">
            Your data is safe. Please try again. If the problem stays, tell the gym team.
          </p>
          {error.digest ? (
            <p className="font-mono text-xs text-muted">Reference: {error.digest}</p>
          ) : null}
        </div>

        <div className="flex w-full flex-col items-stretch gap-3 sm:w-auto sm:flex-row sm:items-center">
          <Button type="button" size="lg" onClick={reset}>
            Try again
          </Button>
          <Button href="/" variant="secondary" size="lg" arrow={false}>
            Back to home
          </Button>
        </div>
      </div>
    </main>
  );
}
