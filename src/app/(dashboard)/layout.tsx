import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { DemoBanner } from '@/components/layout/DemoBanner';
import { InstallBanner } from '@/components/layout/InstallBanner';
import { Navbar } from '@/components/layout/Navbar';
import { Sidebar } from '@/components/layout/Sidebar';
import { createClient, getCurrentProfile } from '@/lib/supabase/server';
import type { Gym } from '@/types/member';

const GYM_COLUMNS =
  'id, slug, name, tagline, logo_url, accent_color, phone, whatsapp, address, city, facebook_url, map_url, timezone, plan, created_at';

const DEFAULT_ACCENT = '#FF1F3D';
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Text without a dictionary key. */
const SKIP_LABEL = 'Skip to main content';

/**
 * The dashboard is private: no search engine may index any page below it.
 * Metadata exported from a layout applies to every page inside this route group.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * Keeps room for the phone tab bar (about 4 rem) plus the home-indicator safe area, so the last
 * line of a page is never hidden. From the large breakpoint up the tab bar is gone and the normal bottom gap returns.
 * Same intent as SIDEBAR_MOBILE_PADDING_CLASS (a value exported by a client module cannot be read here).
 */
const MAIN_PADDING = 'px-4 pb-[calc(6rem_+_env(safe-area-inset-bottom))] pt-6 sm:px-6 sm:pt-8 lg:px-8 lg:pb-10';

/* ------------------------------ Branding ------------------------------ */

/**
 * Turns the gym's accent colour into theme variables (space-separated RGB channels).
 * Text on the accent stays readable: near black on light accents, white on dark ones.
 * Returns null for the default lime or an invalid value, so the stylesheet defaults apply.
 */
function buildAccentCss(accent: string | null | undefined): string | null {
  if (!accent || !HEX_COLOR.test(accent) || accent.toUpperCase() === DEFAULT_ACCENT) return null;

  const r = parseInt(accent.slice(1, 3), 16);
  const g = parseInt(accent.slice(3, 5), 16);
  const b = parseInt(accent.slice(5, 7), 16);

  const linear = (channel: number): number => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  const ink = luminance > 0.4 ? '12 16 16' : '255 255 255';

  // The selector is more specific than :root and .light, so it wins in both themes and also reaches modals and toasts.
  return `html, html.dark, html.light { --accent: ${r} ${g} ${b}; --accent-ink: ${ink}; }`;
}

/* Soft entrance for the page content. Skipped when the user prefers reduced motion. */
const ENTRANCE_CSS = `
@keyframes gymora-page-in { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: no-preference) { .gymora-page-in { animation: gymora-page-in 0.5s cubic-bezier(0.22, 1, 0.36, 1) both; } }
`;

/* ------------------------------ Layout ------------------------------ */

export default async function DashboardLayout({ children }: Readonly<{ children: ReactNode }>) {
  // Session check on the server: nobody reaches the dashboard without an active profile.
  const current = await getCurrentProfile();
  if (!current) redirect('/login');

  const supabase = await createClient();
  const { data } = await supabase.from('gyms').select(GYM_COLUMNS).eq('id', current.gym_id).maybeSingle();
  // If the branding lookup fails the dashboard still opens, with the default Gymora branding.
  const gym = (data as Gym | null) ?? null;

  const { profile, role } = current;
  const accentCss = buildAccentCss(gym?.accent_color);

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: `${ENTRANCE_CSS}${accentCss ?? ''}` }} />

      <a
        href="#main-content"
        className="sr-only z-[70] rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-ink focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        {SKIP_LABEL}
      </a>

      <div className="flex min-h-dvh bg-bg text-text">
        <Sidebar role={role} gym={gym} />

        <div className="flex min-w-0 flex-1 flex-col">
          <Navbar
            variant="dashboard"
            gym={gym}
            profile={{
              full_name: profile.full_name,
              role: profile.role,
              email: profile.email ?? current.user.email ?? null,
              photo_url: profile.photo_url,
            }}
          />

          <main id="main-content" tabIndex={-1} className={`flex-1 outline-none ${MAIN_PADDING}`}>
            <div className="gymora-page-in mx-auto w-full max-w-content">
              <DemoBanner />
              <InstallBanner />
              {children}
            </div>
          </main>
        </div>
      </div>
    </>
  );
}
