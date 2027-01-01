'use client';

import { FEATURES, GYM_OPEN_24H } from '@/constants/config';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Bell, ChevronDown, LogOut, Menu, Moon, Search, Settings, Sun, X } from 'lucide-react';
import { toast } from 'sonner';
import { APP_NAME, THEME_COOKIE } from '@/constants/config';
import { t, type TranslationKey } from '@/constants/translations';
import { createClient } from '@/lib/supabase/client';
import { cn, initials } from '@/lib/utils';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Logo, type LogoGym } from '@/components/ui/Logo';
import { NAV_ITEMS, getHomeHref, resolveNavItem } from '@/components/layout/Sidebar';
import type { Profile } from '@/types/member';

/* ------------------------------ Shared constants ------------------------------ */

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Text without a dictionary key. */
const SKIP_LABEL = 'Skip to main content';

/**
 * Section ids of the public landing page, in menu order. The landing sections must use exactly
 * these ids, and should have a scroll margin of about 6rem (class `scroll-mt-24`).
 */
const ALL_PUBLIC_SECTION_LINKS = [
  { id: 'services', labelKey: 'site.nav.services' },
  { id: 'karate', labelKey: 'site.nav.karate' },
  { id: 'schedule', labelKey: 'site.nav.schedule' },
  { id: 'gallery', labelKey: 'site.nav.gallery' },
  { id: 'plans', labelKey: 'site.nav.plans' },
  { id: 'contact', labelKey: 'site.nav.contact' },
] as const satisfies ReadonlyArray<{ id: string; labelKey: TranslationKey }>;

/** Menu links of the sections that are shown: no karate section when karate is off, no schedule for a 24 hour gym. */
export const PUBLIC_SECTION_LINKS: ReadonlyArray<{ id: string; labelKey: TranslationKey }> = ALL_PUBLIC_SECTION_LINKS.filter(
  (link) =>
    (link.id !== 'karate' || FEATURES.karate) &&
    (link.id !== 'schedule' || !GYM_OPEN_24H) &&
    (link.id !== 'gallery' || FEATURES.photoSections),
);

/** Round 44 px control on phones, 40 px from the small breakpoint up. Used by every dashboard top bar button. */
const ROUND_CONTROL =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-border/40 bg-text/10 text-text transition-colors duration-300 ease-out-expo hover:border-accent sm:size-10';

/* ------------------------------ Props ------------------------------ */

export interface PublicNavbarProps {
  variant: 'public';
  /** The gym whose logo is shown. Falls back to the Fitness SCNZ files. */
  gym?: LogoGym | null;
  /** Logo and a back link only. Used on the admission page. */
  minimal?: boolean;
  className?: string;
}

export interface DashboardNavbarProps {
  variant: 'dashboard';
  /** Page title. When omitted it is taken from the menu item that matches the current URL. */
  title?: string;
  subtitle?: string;
  /** The signed-in user. While null the user menu shows a loading placeholder. */
  profile: Pick<Profile, 'full_name' | 'role' | 'email' | 'photo_url'> | null;
  gym?: LogoGym | null;
  /** Number shown on the bell. 0 or undefined hides the badge. */
  unreadCount?: number;
  /** Custom log-out. Without it the Supabase session is closed and the user goes to /login. */
  onSignOut?: () => void | Promise<void>;
  className?: string;
}

export type NavbarProps = PublicNavbarProps | DashboardNavbarProps;

/** Two variants: the floating public website bar and the dashboard top bar. */
export function Navbar(props: NavbarProps) {
  return props.variant === 'public' ? <PublicNavbar {...props} /> : <DashboardNavbar {...props} />;
}

/* ============================================================================
   PUBLIC NAVBAR
   Transparent on top of the hero, a blurred dark pill after scrolling, hides when scrolling down.
   It is fixed (it never takes space in the page flow), about 5 rem tall including its top gap.
   It always uses dark styling because the site hero is dark in both themes.
   ============================================================================ */

function getFocusable(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => element.offsetParent !== null);
}

function PublicNavbar({ gym, minimal = false, className }: PublicNavbarProps) {
  const pathname = usePathname();
  const reduceMotion = useReducedMotion();
  const menuId = useId();

  const [scrolled, setScrolled] = useState<boolean>(false);
  const [hidden, setHidden] = useState<boolean>(false);
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const [sectionId, setSectionId] = useState<string | null>(null);
  const menuOpenRef = useRef<boolean>(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    menuOpenRef.current = menuOpen;
  }, [menuOpen]);

  // Scroll state: blurred after 24px, hidden when scrolling down past the hero edge, back on any upward scroll.
  useEffect(() => {
    let lastY = window.scrollY;
    let frame = 0;

    const update = (): void => {
      frame = 0;
      const y = window.scrollY;
      setScrolled(y > 24);
      const delta = y - lastY;
      if (Math.abs(delta) > 6) {
        setHidden(delta > 0 && y > 160 && !menuOpenRef.current);
        lastY = y;
      }
    };
    const onScroll = (): void => {
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []);

  // Highlight the link of the section that is in the middle of the screen (home page only).
  useEffect(() => {
    if (minimal || pathname !== '/') return;
    const elements = PUBLIC_SECTION_LINKS.map((link) => document.getElementById(link.id)).filter(
      (element): element is HTMLElement => element !== null,
    );
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setSectionId(entry.target.id);
        });
      },
      { rootMargin: '-45% 0px -50% 0px' },
    );
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [pathname, minimal]);

  // Close the menu after navigating.
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // The full-screen menu is for phones and tablets only. Rotating or resizing to a desktop width closes it.
  useEffect(() => {
    if (!menuOpen) return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const onChange = (event: MediaQueryListEvent): void => {
      if (event.matches) setMenuOpen(false);
    };
    desktop.addEventListener('change', onChange);
    return () => desktop.removeEventListener('change', onChange);
  }, [menuOpen]);

  const closeMenu = useCallback((): void => setMenuOpen(false), []);
  const activeId = !minimal && pathname === '/' ? sectionId : null;

  return (
    <>
      <motion.header
        initial={false}
        animate={{ y: hidden ? '-140%' : '0%' }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.45, ease: EASE_OUT_EXPO }}
        onFocusCapture={() => setHidden(false)}
        className={cn('surface-dark fixed inset-x-0 top-0 z-50 px-3 pt-3 text-white sm:px-5 sm:pt-4', className)}
      >
        <a
          href="#main"
          className="sr-only rounded-full bg-accent px-5 py-3 text-sm font-semibold text-accent-ink focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10"
        >
          {SKIP_LABEL}
        </a>

        <div
          className={cn(
            'mx-auto flex h-16 max-w-content items-center justify-between gap-3 rounded-full border px-4 sm:px-6',
            !minimal && 'lg:grid lg:grid-cols-[1fr_auto_1fr]',
            'transition-[background-color,border-color,box-shadow] duration-500 ease-out-expo',
            scrolled
              ? 'border-white/15 bg-near-black/80 shadow-[0_12px_40px_-16px_rgba(0,0,0,0.8)] backdrop-blur-xl'
              : 'border-transparent bg-transparent',
          )}
        >
          <Link href="/" aria-label={gym?.name ?? APP_NAME} className="inline-flex shrink-0 items-center justify-self-start rounded-xl">
            <Logo variant="lockup" size="md" gym={gym} priority />
          </Link>

          {!minimal && (
            <nav aria-label={t('site.nav.menu')} className="hidden lg:block">
              <ul className="flex items-center gap-1">
                {PUBLIC_SECTION_LINKS.map((link) => {
                  const active = activeId === link.id;
                  return (
                    <li key={link.id}>
                      <Link
                        href={`/#${link.id}`}
                        aria-current={active ? 'location' : undefined}
                        className={cn(
                          'relative inline-flex h-11 items-center rounded-full px-4 text-sm font-medium',
                          'transition-colors duration-300 ease-out-expo',
                          active ? 'text-white' : 'text-white/70 hover:text-white',
                        )}
                      >
                        {t(link.labelKey)}
                        {active && (
                          <motion.span
                            layoutId="public-nav-dot"
                            aria-hidden="true"
                            className="absolute inset-x-1/2 bottom-1 size-1 -translate-x-1/2 rounded-full bg-accent"
                            transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }}
                          />
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}

          <div className="flex items-center gap-2 justify-self-end sm:gap-3">
            {minimal ? (
              <Button href="/" variant="secondary" size="sm" magnetic={false}>
                {t('actions.back')}
              </Button>
            ) : (
              <>
                <Link
                  href="/login"
                  className="hidden h-11 items-center rounded-full px-4 text-sm font-medium text-white/80 transition-colors duration-300 ease-out-expo hover:text-white sm:inline-flex"
                >
                  {t('site.nav.login')}
                </Link>
                <Button href="/admission" variant="white" size="sm" arrow className="hidden sm:inline-flex">
                  {t('site.nav.joinNow')}
                </Button>
                <button suppressHydrationWarning
                  ref={menuButtonRef}
                  type="button"
                  onClick={() => setMenuOpen(true)}
                  aria-label={t('site.nav.menu')}
                  aria-haspopup="dialog"
                  aria-expanded={menuOpen}
                  aria-controls={menuOpen ? menuId : undefined}
                  className="inline-flex size-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white transition-colors duration-300 ease-out-expo hover:border-accent lg:hidden"
                >
                  <Menu className="size-5" aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </div>
      </motion.header>

      {!minimal && (
        <AnimatePresence>
          {menuOpen && (
            <MobileMenu id={menuId} gym={gym} activeId={activeId} onClose={closeMenu} returnFocusRef={menuButtonRef} />
          )}
        </AnimatePresence>
      )}
    </>
  );
}

interface MobileMenuProps {
  id: string;
  gym?: LogoGym | null;
  activeId: string | null;
  onClose: () => void;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
}

/** Full-screen menu for phones and tablets: big links, staggered in, focus trapped, Escape closes. */
function MobileMenu({ id, gym, activeId, onClose, returnFocusRef }: MobileMenuProps) {
  const reduceMotion = useReducedMotion();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const body = document.body;
    const previousOverflow = body.style.overflow;
    body.style.overflow = 'hidden';
    closeRef.current?.focus({ preventScroll: true });
    const returnTarget = returnFocusRef.current;
    return () => {
      body.style.overflow = previousOverflow;
      returnTarget?.focus({ preventScroll: true });
    };
  }, [returnFocusRef]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = getFocusable(panelRef.current);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const itemTransition = (index: number) =>
    reduceMotion ? { duration: 0 } : { duration: 0.6, ease: EASE_OUT_EXPO, delay: 0.08 + index * 0.06 };

  return (
    <motion.div
      id={id}
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('site.nav.menu')}
      onKeyDown={handleKeyDown}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={reduceMotion ? { duration: 0 } : { duration: 0.3, ease: EASE_OUT_EXPO }}
      className="surface-dark fixed inset-0 z-[60] flex flex-col bg-near-black/95 text-white backdrop-blur-2xl"
    >
      <div className="flex h-24 shrink-0 items-center justify-between px-5 pt-[env(safe-area-inset-top)]">
        <Link href="/" onClick={onClose} aria-label={gym?.name ?? APP_NAME} className="inline-flex items-center rounded-xl">
          <Logo variant="lockup" size="md" gym={gym} />
        </Link>
        <button suppressHydrationWarning
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={t('site.nav.closeMenu')}
          className="inline-flex size-11 items-center justify-center rounded-full border border-white/15 bg-white/10 transition-colors duration-300 ease-out-expo hover:border-accent"
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>

      <nav aria-label={t('site.nav.menu')} data-lenis-prevent className="flex-1 overflow-y-auto px-5 py-4">
        <ul className="flex flex-col">
          {PUBLIC_SECTION_LINKS.map((link, index) => {
            const active = activeId === link.id;
            return (
              <motion.li
                key={link.id}
                initial={{ opacity: 0, y: 28 }}
                animate={{ opacity: 1, y: 0 }}
                transition={itemTransition(index)}
                className="border-b border-white/10"
              >
                <Link
                  href={`/#${link.id}`}
                  onClick={onClose}
                  aria-current={active ? 'location' : undefined}
                  className={cn(
                    'flex min-h-14 items-center justify-between gap-4 py-3 text-4xl font-semibold tracking-display short:text-3xl',
                    'transition-colors duration-300 ease-out-expo',
                    active ? 'text-accent' : 'text-white hover:text-accent',
                  )}
                >
                  <span>{t(link.labelKey)}</span>
                  <span aria-hidden="true" className="font-mono text-sm font-medium text-muted-gray">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                </Link>
              </motion.li>
            );
          })}
        </ul>
      </nav>

      <motion.div
        initial={{ opacity: 0, y: 28 }}
        animate={{ opacity: 1, y: 0 }}
        transition={itemTransition(PUBLIC_SECTION_LINKS.length)}
        className="flex shrink-0 flex-col gap-3 px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4"
      >
        <Button href="/admission" onClick={onClose} size="lg" fullWidth>
          {t('site.nav.joinNow')}
        </Button>
        <Button href="/login" onClick={onClose} variant="secondary" size="lg" fullWidth magnetic={false}>
          {t('site.nav.login')}
        </Button>
      </motion.div>
    </motion.div>
  );
}

/* ============================================================================
   DASHBOARD NAVBAR
   Page title, search, theme toggle, notification bell, user menu.
   ============================================================================ */

type Theme = 'dark' | 'light';

function subscribeTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

function readTheme(): Theme {
  return document.documentElement.classList.contains('light') ? 'light' : 'dark';
}

/** Current theme, read from the class on <html> (the root layout sets it from the cookie). */
export function useTheme(): { theme: Theme; toggleTheme: () => void } {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, (): Theme => 'dark');
  const router = useRouter();
  const [, startTransition] = useTransition();

  const toggleTheme = useCallback((): void => {
    const next: Theme = readTheme() === 'dark' ? 'light' : 'dark';
    const root = document.documentElement;
    root.classList.remove('dark', 'light');
    root.classList.add(next);

    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=${60 * 60 * 24 * 365}; SameSite=Lax${secure}`;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next === 'light' ? '#FFFFFF' : '#0C1010');

    // Re-render server parts so the toast container picks up the new theme too.
    startTransition(() => router.refresh());
  }, [router]);

  return { theme, toggleTheme };
}

/** Round sun / moon button that switches between the dark and light dashboard theme. */
export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const Icon = theme === 'dark' ? Sun : Moon;
  const label = theme === 'dark' ? t('topbar.lightTheme') : t('topbar.darkTheme');

  return (
    <button suppressHydrationWarning
      type="button"
      onClick={toggleTheme}
      aria-label={t('actions.toggleTheme')}
      title={label}
      className={cn(ROUND_CONTROL, className)}
    >
      <Icon className="size-[18px]" aria-hidden="true" />
    </button>
  );
}

interface SearchFieldProps {
  inputRef?: RefObject<HTMLInputElement | null>;
  autoFocus?: boolean;
  /** Shows the small "/" key hint (desktop only). */
  showShortcut?: boolean;
  onSubmitted?: () => void;
  className?: string;
}

/** Sends the query to the members list (/members?q=...), which searches name, phone and roll number. */
function SearchField({ inputRef, autoFocus = false, showShortcut = false, onSubmitted, className }: SearchFieldProps) {
  const router = useRouter();
  const [query, setQuery] = useState<string>('');

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const value = query.trim();
    if (!value) return;
    router.push(`/members?q=${encodeURIComponent(value)}`);
    onSubmitted?.();
  };

  return (
    <form role="search" onSubmit={submit} className={cn('relative w-full', className)}>
      <Search
        className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted"
        aria-hidden="true"
      />
      <input suppressHydrationWarning
        ref={inputRef}
        type="search"
        name="q"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        autoFocus={autoFocus}
        autoComplete="off"
        maxLength={100}
        placeholder={t('topbar.searchPlaceholder')}
        aria-label={t('actions.search')}
        aria-keyshortcuts="/"
        enterKeyHint="search"
        className={cn(
          'h-11 w-full rounded-full border border-border/40 bg-text/10 pl-11 pr-4 text-sm text-text placeholder:text-muted sm:h-10',
          'transition-colors duration-300 ease-out-expo hover:border-border focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
          showShortcut && 'lg:pr-12',
        )}
      />
      {showShortcut && query === '' && (
        <kbd
          aria-hidden="true"
          className="pointer-events-none absolute right-3 top-1/2 hidden h-6 min-w-6 -translate-y-1/2 items-center justify-center rounded-md border border-border/50 px-1.5 font-mono text-[11px] text-muted lg:inline-flex"
        >
          /
        </kbd>
      )}
    </form>
  );
}

interface AvatarProps {
  name: string;
  photoUrl: string | null;
  className?: string;
}

/** Profile photo with an initials fallback (also used when the photo fails to load). */
function Avatar({ name, photoUrl, className }: AvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showPhoto = photoUrl !== null && photoUrl !== '' && failedUrl !== photoUrl;

  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative inline-flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent text-xs font-bold text-accent-ink',
        className,
      )}
    >
      {showPhoto ? (
        <Image
          src={photoUrl}
          alt=""
          width={72}
          height={72}
          unoptimized
          onError={() => setFailedUrl(photoUrl)}
          className="size-full object-cover"
        />
      ) : (
        initials(name)
      )}
    </span>
  );
}

/** Menu items that are really on screen (items hidden by a breakpoint cannot take focus). */
function getMenuItems(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter(
    (element) => element.offsetParent !== null,
  );
}

interface UserMenuProps {
  profile: NonNullable<DashboardNavbarProps['profile']>;
  onSignOut: () => Promise<void>;
  signingOut: boolean;
}

/** Account dropdown: name, role, theme (phones), settings (owner) and log out. Arrow keys move, Escape closes. */
function UserMenu({ profile, onSignOut, signingOut }: UserMenuProps) {
  const reduceMotion = useReducedMotion();
  const { theme, toggleTheme } = useTheme();
  const [open, setOpen] = useState<boolean>(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const close = useCallback((returnFocus: boolean): void => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    getMenuItems(menuRef.current)[0]?.focus();

    const onPointerDown = (event: PointerEvent): void => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const items = getMenuItems(menuRef.current);
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next = current;
    if (event.key === 'ArrowDown') next = (current + 1) % items.length;
    else if (event.key === 'ArrowUp') next = (current - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else next = items.length - 1;
    items[next]?.focus();
  };

  const itemClass =
    'flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 py-1 text-sm font-medium text-text transition-colors duration-200 hover:bg-text/10 focus-visible:bg-text/10';
  const ThemeIcon = theme === 'dark' ? Sun : Moon;

  return (
    <div ref={rootRef} className="relative">
      <button suppressHydrationWarning
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((previous) => !previous)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t('topbar.userMenu')}: ${profile.full_name}`}
        className="inline-flex h-11 items-center gap-2 rounded-full border border-border/40 bg-text/10 pl-1 pr-1 transition-colors duration-300 ease-out-expo hover:border-accent sm:h-10 sm:pl-0.5 sm:pr-3"
      >
        <Avatar name={profile.full_name} photoUrl={profile.photo_url} className="size-9" />
        <span className="hidden max-w-[8rem] truncate text-sm font-medium text-text md:block">{profile.full_name}</span>
        <ChevronDown
          className={cn('hidden size-4 text-muted transition-transform duration-300 ease-out-expo sm:block', open && 'rotate-180')}
          aria-hidden="true"
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            ref={menuRef}
            role="menu"
            aria-label={t('topbar.userMenu')}
            onKeyDown={handleMenuKeyDown}
            initial={reduceMotion ? false : { opacity: 0, scale: 0.96, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -6 }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.25, ease: EASE_OUT_EXPO }}
            style={{ transformOrigin: 'top right' }}
            className="absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-3xl border border-border/40 bg-surface p-2 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.6)]"
          >
            <div className="flex items-center gap-3 px-3 py-3">
              <Avatar name={profile.full_name} photoUrl={profile.photo_url} className="size-11 text-sm" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-text">{profile.full_name}</p>
                {profile.email && <p className="truncate text-xs text-muted">{profile.email}</p>}
                <Badge size="sm" className="mt-1.5">
                  {t(`terms.${profile.role}`)}
                </Badge>
              </div>
            </div>
            <div role="separator" className="mx-2 my-1 h-px bg-border/30" />
            {/* The standalone theme button is hidden on phones to keep the top bar roomy, so it lives here instead. */}
            <button suppressHydrationWarning
              type="button"
              role="menuitem"
              onClick={() => {
                close(false);
                toggleTheme();
              }}
              className={cn(itemClass, 'sm:hidden')}
            >
              <ThemeIcon className="size-4 text-muted" aria-hidden="true" />
              {theme === 'dark' ? t('topbar.lightTheme') : t('topbar.darkTheme')}
            </button>
            {profile.role === 'owner' && (
              <Link href="/settings" role="menuitem" onClick={() => close(false)} className={itemClass}>
                <Settings className="size-4 text-muted" aria-hidden="true" />
                {t('nav.settings')}
              </Link>
            )}
            <button suppressHydrationWarning
              type="button"
              role="menuitem"
              disabled={signingOut}
              onClick={() => {
                close(false);
                void onSignOut();
              }}
              className={cn(itemClass, 'text-danger disabled:opacity-60')}
            >
              <LogOut className="size-4" aria-hidden="true" />
              {t('nav.logout')}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

function DashboardNavbar({ title, subtitle, profile, gym, unreadCount, onSignOut, className }: DashboardNavbarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const reduceMotion = useReducedMotion();

  const [mobileSearchOpen, setMobileSearchOpen] = useState<boolean>(false);
  const [signingOut, setSigningOut] = useState<boolean>(false);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const role = profile?.role ?? null;
  const canSearch = role === 'owner' || role === 'admin';
  const canSeeNotifications = canSearch;

  const matched = resolveNavItem(pathname, NAV_ITEMS);
  const pageTitle = title ?? (matched ? t(matched.labelKey) : (gym?.name ?? APP_NAME));
  const unread = unreadCount !== undefined && unreadCount > 0 ? unreadCount : 0;
  const onNotificationsPage = pathname === '/notifications';

  // Close the phone search row after navigating.
  useEffect(() => {
    setMobileSearchOpen(false);
  }, [pathname]);

  // "/" jumps to the search box, like most dashboards.
  useEffect(() => {
    if (!canSearch) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      event.preventDefault();
      const input = searchRef.current;
      if (input && input.offsetParent !== null) input.focus();
      else setMobileSearchOpen(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [canSearch]);

  const handleSignOut = useCallback(async (): Promise<void> => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      if (onSignOut) {
        await onSignOut();
        return;
      }
      const { error } = await createClient().auth.signOut();
      if (error) {
        toast.error(t('states.error'));
        return;
      }
      router.replace('/login');
      router.refresh();
    } catch {
      toast.error(t('states.error'));
    } finally {
      setSigningOut(false);
    }
  }, [onSignOut, router, signingOut]);

  const bellLabel = unread > 0 ? `${t('topbar.notifications')} (${unread > 99 ? '99+' : unread})` : t('topbar.notifications');

  return (
    <header
      className={cn(
        'sticky top-0 z-30 border-b border-border/30 bg-bg/80 pt-[env(safe-area-inset-top)] backdrop-blur-xl',
        className,
      )}
    >
      {/* Side padding matches the page content (px-4 / sm:px-6 / lg:px-8) so the title lines up with the page. */}
      <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
        {/* The sidebar is a bottom bar on phones, so the logo lives here. */}
        <Link
          href={getHomeHref(role)}
          aria-label={gym?.name ?? APP_NAME}
          className="inline-flex shrink-0 items-center rounded-xl lg:hidden"
        >
          <Logo variant="mark" size="md" gym={gym} />
        </Link>

        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-semibold leading-tight tracking-display text-text sm:text-xl">{pageTitle}</p>
          {subtitle && <p className="hidden truncate text-xs text-muted sm:block">{subtitle}</p>}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {canSearch && (
            <>
              <SearchField inputRef={searchRef} showShortcut className="hidden md:block md:w-56 lg:w-80" />
              <button suppressHydrationWarning
                type="button"
                onClick={() => setMobileSearchOpen((previous) => !previous)}
                aria-label={t('actions.search')}
                aria-expanded={mobileSearchOpen}
                className={cn(ROUND_CONTROL, 'md:hidden')}
              >
                {mobileSearchOpen ? <X className="size-[18px]" aria-hidden="true" /> : <Search className="size-[18px]" aria-hidden="true" />}
              </button>
            </>
          )}

          <ThemeToggle className="max-sm:hidden" />

          {canSeeNotifications && (
            <Link
              href="/notifications"
              aria-label={bellLabel}
              aria-current={onNotificationsPage ? 'page' : undefined}
              className={cn(ROUND_CONTROL, 'relative', onNotificationsPage && 'border-accent')}
            >
              <Bell className="size-[18px]" aria-hidden="true" />
              {unread > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -right-1 -top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-bold leading-5 text-accent-ink"
                >
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
            </Link>
          )}

          {profile ? (
            <UserMenu profile={profile} onSignOut={handleSignOut} signingOut={signingOut} />
          ) : (
            <span aria-hidden="true" className="skeleton size-11 rounded-full sm:size-10" />
          )}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {canSearch && mobileSearchOpen && (
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.3, ease: EASE_OUT_EXPO }}
            className="px-4 pb-3 sm:px-6 md:hidden"
          >
            <SearchField autoFocus onSubmitted={() => setMobileSearchOpen(false)} />
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
