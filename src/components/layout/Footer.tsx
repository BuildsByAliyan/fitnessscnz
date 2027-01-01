'use client';

import { SOCIAL_INSTAGRAM_URL } from '@/constants/brand';
import type { ReactNode, SVGProps } from 'react';
import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import { Clock, MapPin, MessageCircle, Phone } from 'lucide-react';
import { GYM_CLOSED_DAYS, GYM_OPEN_24H, GYM_SESSIONS, GYM_WORKING_DAYS } from '@/constants/config';
import { t, type TranslationKey } from '@/constants/translations';
import { buildTelLink, buildWhatsAppLink, cn, formatTime12h } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Logo, PoweredByGymora, type LogoGym } from '@/components/ui/Logo';
import { PUBLIC_SECTION_LINKS } from '@/components/layout/Navbar';
import type { Gym } from '@/types/member';

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Text without a dictionary key. */
const DEFAULT_GYM_NAME = 'Fitness SCNZ';
const DEFAULT_ADDRESS = 'V4GP+JXC, Block 5, Shah Faisal Colony, Shah Faisal Town, Karachi';
const BRAND_DESCRIPTION = 'Open 24 hours, with modern machines and equipment in Shah Faisal Town, Karachi.';
const EXPLORE_LABEL = 'Explore';
const EXPLORE_NAV_LABEL = 'Footer navigation';
const VISIT_LABEL = 'Visit us';
const CTA_TITLE = 'Ready to start training?';

/** Opening hours lines, built from the shared gym constants so the footer, website and settings always agree. */
const DAY_NAMES: Record<string, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const HOURS_DAYS_TEXT = GYM_OPEN_24H ? 'Every day' : `${DAY_NAMES[GYM_WORKING_DAYS[0]]} - ${DAY_NAMES[GYM_WORKING_DAYS[GYM_WORKING_DAYS.length - 1]]}`;
const HOURS_CLOSED_TEXT = GYM_OPEN_24H ? 'Never closed' : `Closed on ${GYM_CLOSED_DAYS.map((day) => DAY_NAMES[day]).join(', ')}`;
const HOURS_LINES: readonly string[] = GYM_OPEN_24H
  ? ['Open 24 hours']
  : GYM_SESSIONS.map((session) => `${formatTime12h(session.start)} - ${formatTime12h(session.end)}`);

/** Only the fields the footer reads, so a full Gym row or a small subset both work. */
export type FooterGym = LogoGym &
  Partial<Pick<Gym, 'tagline' | 'phone' | 'whatsapp' | 'address' | 'city' | 'facebook_url' | 'map_url'>>;

export interface FooterProps {
  /** The gym shown in the footer. Without it the Fitness SCNZ defaults are used. */
  gym?: FooterGym | null;
  className?: string;
}

/** lucide-react has no brand icons, so the Facebook mark is drawn here. */
function FacebookIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...props}>
      <path d="M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H7.8v3h2.6V21h3.1Z" />
    </svg>
  );
}

/** lucide-react has no brand icons, so the Instagram mark is drawn here. */
function InstagramIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" {...props}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.2" cy="6.8" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

interface Reveal {
  index: number;
  className?: string;
  children: ReactNode;
}

/** Fade-up on scroll, once. Plain element when the visitor prefers reduced motion. */
function FooterBlock({ index, className, children }: Reveal) {
  const reduceMotion = useReducedMotion();
  if (reduceMotion) return <div className={className}>{children}</div>;
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.7, ease: EASE_OUT_EXPO, delay: index * 0.08 }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

const socialClass =
  'inline-flex size-11 items-center justify-center rounded-full border border-white/15 text-white transition-colors duration-300 ease-out-expo hover:border-accent hover:text-accent';

const columnTitleClass = 'mb-4 text-sm font-semibold uppercase tracking-[0.14em] text-white';

const inlineLinkClass =
  'inline-flex min-h-11 items-center text-sm text-white underline decoration-white/30 underline-offset-4 transition-colors duration-300 ease-out-expo hover:text-accent hover:decoration-accent';

/** Small round icon that starts each "Visit us" row. */
function RowIcon({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-white/5 text-accent">
      {children}
    </span>
  );
}

/** Adds the city only when the address does not already end with it. */
function buildAddress(gym: FooterGym | null | undefined): string {
  if (!gym) return DEFAULT_ADDRESS;
  const address = gym.address?.trim() ?? '';
  const city = gym.city?.trim() ?? '';
  if (!city || address.toLowerCase().includes(city.toLowerCase())) return address;
  return address ? `${address}, ${city}` : city;
}

/**
 * Public website footer, four calm blocks on a dark surface:
 * brand and socials, "Explore" links in two columns, "Visit us" (address, phone, hours),
 * then a slim "Join now" strip and the bottom bar. A faint FITNESS SCNZ wordmark sits behind everything.
 * Any contact item without data is hidden, never shown empty.
 */
export function Footer({ gym, className }: FooterProps) {
  const name = gym?.name?.trim() || DEFAULT_GYM_NAME;
  const tagline = gym?.tagline?.trim() || t('site.footer.tagline');
  const phone = gym?.phone?.trim() || null;
  const telHref = buildTelLink(phone);
  const whatsappHref = buildWhatsAppLink(gym?.whatsapp ?? gym?.phone);
  const facebookHref = gym?.facebook_url?.trim() || null;
  const mapHref = gym?.map_url?.trim() || null;
  const address = buildAddress(gym);
  const year = new Date().getFullYear();

  const exploreLinks: ReadonlyArray<{ href: string; labelKey: TranslationKey }> = [
    ...PUBLIC_SECTION_LINKS.map((link) => ({ href: `/#${link.id}`, labelKey: link.labelKey })),
    { href: '/admission', labelKey: 'site.nav.joinNow' },
  ];

  const hasSocials = true;
  const hasPhoneRow = Boolean(phone || whatsappHref);

  return (
    <footer className={cn('surface-dark relative isolate overflow-hidden bg-near-black text-white', className)}>
      {/* Very faint wordmark. Fluid size, so the page edge never crops it. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 flex justify-center text-white/[0.045] [&>span>span]:text-[clamp(3rem,16vw,15rem)]"
      >
        <Logo variant="watermark" gym={gym} />
      </div>

      <div className="mx-auto max-w-content px-5 pt-16 sm:px-8 sm:pt-20">
        <div className="grid gap-12 sm:grid-cols-2 lg:grid-cols-12 lg:gap-8">
          {/* 1. Brand */}
          <FooterBlock index={0} className="flex flex-col items-start gap-5 sm:col-span-2 lg:col-span-5">
            <Link href="/" aria-label={name} className="inline-flex items-center rounded-xl">
              <Logo variant="lockup" size="lg" gym={gym} />
            </Link>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">{tagline}</p>
            <p className="max-w-sm text-balance text-base text-muted-gray">{BRAND_DESCRIPTION}</p>
            {hasSocials && (
              <div className="flex items-center gap-3" aria-label={t('site.footer.followUs')} role="group">
                <a
                  href={SOCIAL_INSTAGRAM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Instagram"
                  className={socialClass}
                >
                  <InstagramIcon className="size-5" />
                </a>
                {facebookHref && (
                  <a
                    href={facebookHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('site.contact.facebook')}
                    className={socialClass}
                  >
                    <FacebookIcon className="size-5" />
                  </a>
                )}
                {whatsappHref && (
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('site.contact.whatsapp')}
                    className={socialClass}
                  >
                    <MessageCircle className="size-5" aria-hidden="true" />
                  </a>
                )}
                {telHref && (
                  <a href={telHref} aria-label={t('site.contact.callNow')} className={socialClass}>
                    <Phone className="size-5" aria-hidden="true" />
                  </a>
                )}
              </div>
            )}
          </FooterBlock>

          {/* 2. Explore: quiet links in two columns */}
          <FooterBlock index={1} className="lg:col-span-3">
            <h2 className={columnTitleClass}>{EXPLORE_LABEL}</h2>
            <nav aria-label={EXPLORE_NAV_LABEL}>
              <ul className="grid grid-cols-2 gap-x-6">
                {exploreLinks.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="group inline-flex min-h-11 items-center text-sm text-muted-gray transition-colors duration-300 ease-out-expo hover:text-white focus-visible:text-white"
                    >
                      <span className="relative">
                        {t(link.labelKey)}
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-0 -bottom-0.5 h-px origin-left scale-x-0 bg-accent transition-transform duration-300 ease-out-expo group-hover:scale-x-100 group-focus-visible:scale-x-100"
                        />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          </FooterBlock>

          {/* 3. Visit us */}
          <FooterBlock index={2} className="lg:col-span-4">
            <h2 className={columnTitleClass}>{VISIT_LABEL}</h2>
            <ul className="flex flex-col gap-5 text-sm text-muted-gray">
              {address && (
                <li className="flex items-start gap-3">
                  <RowIcon>
                    <MapPin className="size-4" aria-hidden="true" />
                  </RowIcon>
                  <div className="min-w-0">
                    <p className="pt-1.5 text-white">{address}</p>
                    {mapHref && (
                      <a href={mapHref} target="_blank" rel="noopener noreferrer" className={inlineLinkClass}>
                        {t('site.contact.directions')}
                      </a>
                    )}
                  </div>
                </li>
              )}
              {hasPhoneRow && (
                <li className="flex items-start gap-3">
                  <RowIcon>
                    <Phone className="size-4" aria-hidden="true" />
                  </RowIcon>
                  <div className="min-w-0">
                    {phone &&
                      (telHref ? (
                        <a
                          href={telHref}
                          className="inline-flex min-h-9 items-center font-mono text-base text-white transition-colors duration-300 ease-out-expo hover:text-accent"
                        >
                          {phone}
                        </a>
                      ) : (
                        <p className="pt-1.5 font-mono text-base text-white">{phone}</p>
                      ))}
                    {whatsappHref && (
                      <div>
                        <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className={inlineLinkClass}>
                          {t('site.contact.chatNow')}
                        </a>
                      </div>
                    )}
                  </div>
                </li>
              )}
              <li className="flex items-start gap-3">
                <RowIcon>
                  <Clock className="size-4" aria-hidden="true" />
                </RowIcon>
                <div className="min-w-0">
                  <p className="text-xs uppercase tracking-wide text-muted-gray">
                    {t('site.contact.hours')} - {HOURS_DAYS_TEXT}
                  </p>
                  <ul className="mt-1 flex flex-col gap-0.5">
                    {HOURS_LINES.map((line) => (
                      <li key={line} className="font-mono text-white">
                        {line}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs text-muted-gray">{HOURS_CLOSED_TEXT}</p>
                </div>
              </li>
            </ul>
          </FooterBlock>
        </div>

        {/* 4. Slim call to action */}
        <FooterBlock
          index={3}
          className="mt-14 flex flex-col gap-4 rounded-3xl bg-tile px-6 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-8"
        >
          <p className="text-lg font-semibold tracking-display text-white">{CTA_TITLE}</p>
          <Button href="/admission">{t('site.nav.joinNow')}</Button>
        </FooterBlock>

        {/* Bottom bar */}
        <div className="mt-10 flex flex-col gap-1 border-t border-white/10 py-4 text-xs text-muted-gray sm:flex-row sm:items-center sm:justify-between">
          <p>
            &copy; {year} {name}. {t('site.footer.rights')}
          </p>
          <div className="flex flex-wrap items-center gap-x-5">
            <Link
              href="/login"
              className="inline-flex min-h-11 items-center transition-colors duration-300 ease-out-expo hover:text-white"
            >
              {t('site.nav.login')}
            </Link>
            <PoweredByGymora className="text-muted-gray" />
          </div>
        </div>
      </div>
    </footer>
  );
}
