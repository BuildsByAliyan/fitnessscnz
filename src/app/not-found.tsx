import type { Metadata } from 'next';
import { Button } from '@/components/ui/Button';
import { Logo } from '@/components/ui/Logo';

export const metadata: Metadata = {
  title: 'Page not found',
  robots: { index: false, follow: false },
};

/** Shown for every unknown address. Branded to match the website and the dashboard. */
export default function NotFound() {
  return (
    <main
      id="main"
      className="relative isolate flex min-h-svh items-center justify-center overflow-hidden bg-bg px-6 py-16 text-text"
    >
      {/* Soft lime glow and a huge outlined number. Both are decoration only. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[32rem] w-[32rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/10 blur-[120px]"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -z-10 -translate-x-1/2 -translate-y-1/2 select-none text-[clamp(10rem,36vw,26rem)] font-bold leading-none tracking-tighter text-transparent [-webkit-text-stroke:1px_rgb(var(--border)/0.45)]"
      >
        404
      </span>

      <div className="flex w-full max-w-lg flex-col items-center gap-8 text-center">
        <Logo variant="mark" size="lg" />

        <div className="flex flex-col gap-3">
          <p className="font-mono text-sm uppercase tracking-[0.2em] text-accent">Error 404</p>
          <h1 className="text-balance text-[clamp(2rem,5vw,3.25rem)] font-semibold leading-[1.05] tracking-display">
            This page is not here
          </h1>
          <p className="text-pretty text-base text-muted sm:text-lg">
            The link may be broken or the page may have moved. Go back to the home page and try again.
          </p>
        </div>

        <div className="flex w-full flex-col items-stretch gap-3 sm:w-auto sm:flex-row sm:items-center">
          <Button href="/" size="lg">
            Back to home
          </Button>
          <Button href="/dashboard" variant="secondary" size="lg" arrow={false}>
            Open dashboard
          </Button>
        </div>
      </div>
    </main>
  );
}
