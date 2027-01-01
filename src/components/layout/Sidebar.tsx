'use client';

import { FEATURES } from '@/constants/config';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Bell,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Dumbbell,
  Ellipsis,
  History,
  Inbox,
  LayoutDashboard,
  Medal,
  PieChart,
  Receipt,
  ScanLine,
  Settings,
  Siren,
  Swords,
  TrendingUp,
  UserX,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { Logo, PoweredByGymora, type LogoGym } from '@/components/ui/Logo';
import { Modal } from '@/components/ui/Modal';
import { t, type TranslationKey } from '@/constants/translations';
import type { UserRole } from '@/types/member';
import { cn } from '@/lib/utils';

/* ------------------------------ Navigation map ------------------------------ */

export type NavGroupKey = 'overview' | 'people' | 'operations' | 'finance' | 'system';

export interface NavItem {
  /** Stable key, also used for React keys. */
  key: string;
  href: string;
  labelKey: TranslationKey;
  icon: LucideIcon;
  group: NavGroupKey;
  /** Roles that can see and open this page. Mirrors the rules in src/middleware.ts. */
  roles: readonly UserRole[];
}

export interface NavGroup {
  key: NavGroupKey;
  labelKey: TranslationKey;
  items: NavItem[];
}

const ALL_ROLES: readonly UserRole[] = ['owner', 'admin', 'trainer'];
const MANAGERS: readonly UserRole[] = ['owner', 'admin'];
const OWNER_ONLY: readonly UserRole[] = ['owner'];

/**
 * Every dashboard page that appears in the menu, in display order.
 * Roles match src/middleware.ts: trainers reach attendance and karate only; admins reach everything
 * except settings, reports and expenses (owner only).
 */
const ALL_NAV_ITEMS: readonly NavItem[] = [
  { key: 'dashboard', href: '/dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard, group: 'overview', roles: MANAGERS },

  { key: 'members', href: '/members', labelKey: 'nav.members', icon: Users, group: 'people', roles: MANAGERS },
  { key: 'at-risk', href: '/members/at-risk', labelKey: 'nav.atRisk', icon: Siren, group: 'people', roles: MANAGERS },
  { key: 'inactive', href: '/members/inactive', labelKey: 'nav.inactive', icon: UserX, group: 'people', roles: MANAGERS },
  { key: 'admissions', href: '/admissions', labelKey: 'nav.admissions', icon: Inbox, group: 'people', roles: MANAGERS },
  { key: 'karate', href: '/karate', labelKey: 'nav.karate', icon: Swords, group: 'people', roles: ALL_ROLES },
  { key: 'batches', href: '/karate/batches', labelKey: 'nav.batches', icon: ClipboardList, group: 'people', roles: ALL_ROLES },
  { key: 'belts', href: '/karate/belts', labelKey: 'nav.belts', icon: Medal, group: 'people', roles: ALL_ROLES },

  { key: 'attendance', href: '/attendance', labelKey: 'nav.attendance', icon: CalendarCheck, group: 'operations', roles: ALL_ROLES },
  { key: 'scan', href: '/attendance/scan', labelKey: 'nav.scan', icon: ScanLine, group: 'operations', roles: ALL_ROLES },
  { key: 'history', href: '/attendance/history', labelKey: 'nav.history', icon: History, group: 'operations', roles: MANAGERS },
  { key: 'machines', href: '/machines', labelKey: 'nav.machines', icon: Dumbbell, group: 'operations', roles: MANAGERS },

  { key: 'fees', href: '/fees', labelKey: 'nav.fees', icon: Wallet, group: 'finance', roles: MANAGERS },
  { key: 'expenses', href: '/expenses', labelKey: 'nav.expenses', icon: Receipt, group: 'finance', roles: OWNER_ONLY },
  { key: 'profit', href: '/reports/profit', labelKey: 'nav.profitReport', icon: TrendingUp, group: 'finance', roles: OWNER_ONLY },
  { key: 'member-report', href: '/reports/members', labelKey: 'nav.memberReport', icon: PieChart, group: 'finance', roles: OWNER_ONLY },

  { key: 'notifications', href: '/notifications', labelKey: 'nav.notifications', icon: Bell, group: 'system', roles: MANAGERS },
  { key: 'settings', href: '/settings', labelKey: 'nav.settings', icon: Settings, group: 'system', roles: OWNER_ONLY },
];

/** Karate, Batches and Belts are hidden while karate is switched off (FEATURES.karate in config.ts). */
export const NAV_ITEMS: readonly NavItem[] = ALL_NAV_ITEMS.filter(
  (item) => FEATURES.karate || !['karate', 'batches', 'belts'].includes(item.key),
);

const GROUP_ORDER: ReadonlyArray<{ key: NavGroupKey; labelKey: TranslationKey }> = [
  { key: 'overview', labelKey: 'nav.groups.overview' },
  { key: 'people', labelKey: 'nav.groups.people' },
  { key: 'operations', labelKey: 'nav.groups.operations' },
  { key: 'finance', labelKey: 'nav.groups.finance' },
  { key: 'system', labelKey: 'nav.groups.system' },
];

/** Where the logo links to for each role (same as the post-login screen in the middleware). */
export function getHomeHref(role: UserRole | null): string {
  return role === 'trainer' ? '/attendance' : '/dashboard';
}

/** Menu items a role is allowed to see, grouped and ordered. Empty groups are dropped. */
export function getNavGroups(role: UserRole | null): NavGroup[] {
  if (!role) return [];
  return GROUP_ORDER.map((group) => ({
    ...group,
    items: NAV_ITEMS.filter((item) => item.group === group.key && item.roles.includes(role)),
  })).filter((group) => group.items.length > 0);
}

function matchesPath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * The menu item that owns a pathname. The longest matching href wins, so /members/at-risk
 * highlights "At-risk members" and /members/12 highlights "Members".
 */
export function resolveNavItem(pathname: string, items: readonly NavItem[] = NAV_ITEMS): NavItem | null {
  let best: NavItem | null = null;
  for (const item of items) {
    if (!matchesPath(pathname, item.href)) continue;
    if (!best || item.href.length > best.href.length) best = item;
  }
  return best;
}

/** The few pages pinned to the phone tab bar for each role. Everything else lives behind "More". */
const MOBILE_TAB_KEYS: Record<UserRole, readonly string[]> = {
  owner: ['dashboard', 'members', 'attendance', 'fees'],
  admin: ['dashboard', 'members', 'attendance', 'fees'],
  trainer: ['attendance', 'scan', 'karate'],
};

/** Layout helper: add this to the main content wrapper so the phone tab bar never covers content. */
export const SIDEBAR_MOBILE_PADDING_CLASS = 'pb-24 lg:pb-0';

/** Text without a dictionary key. */
const COLLAPSE_LABEL = 'Collapse sidebar';
const MENU_LABEL = 'Dashboard menu';

const COLLAPSE_STORAGE_KEY = 'gymora_sidebar_collapsed';
const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

/* ------------------------------ Shared pieces ------------------------------ */

function useIndicatorTransition() {
  const reduceMotion = useReducedMotion();
  return reduceMotion ? { duration: 0 } : { type: 'spring' as const, stiffness: 420, damping: 36 };
}

interface NavLinkListProps {
  groups: NavGroup[];
  activeKey: string | null;
  collapsed: boolean;
  /** Unique layoutId so the desktop sidebar and the drawer never share one indicator. */
  indicatorId: string;
  onNavigate?: () => void;
}

/** Grouped menu used by the desktop sidebar and by the phone drawer. */
function NavLinkList({ groups, activeKey, collapsed, indicatorId, onNavigate }: NavLinkListProps) {
  const transition = useIndicatorTransition();
  const idPrefix = useId();

  return (
    <div className="flex flex-col gap-5">
      {groups.map((group) => {
        const headingId = `${idPrefix}-${group.key}`;
        return (
          <div key={group.key} role="group" aria-labelledby={headingId} className="flex flex-col gap-1">
            <p
              id={headingId}
              className={cn(
                'px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-gray',
                collapsed && 'sr-only',
              )}
            >
              {t(group.labelKey)}
            </p>
            {collapsed && <span aria-hidden="true" className="mx-3 mb-1 h-px bg-white/10" />}
            <ul className="flex flex-col gap-1">
              {group.items.map((item) => {
                const active = item.key === activeKey;
                const Icon = item.icon;
                const label = t(item.labelKey);
                return (
                  <li key={item.key}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      aria-label={collapsed ? label : undefined}
                      title={collapsed ? label : undefined}
                      className={cn(
                        'relative flex min-h-11 items-center gap-3 rounded-2xl px-3 py-1 text-sm font-medium',
                        'transition-colors duration-300 ease-out-expo',
                        collapsed && 'justify-center px-0',
                        active ? 'text-accent-ink' : 'text-muted-gray hover:bg-white/5 hover:text-white',
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId={indicatorId}
                          aria-hidden="true"
                          className="absolute inset-0 rounded-2xl bg-accent"
                          transition={transition}
                        />
                      )}
                      <Icon className="relative z-10 size-5 shrink-0" aria-hidden="true" />
                      <span className={cn('relative z-10 truncate', active && 'font-semibold', collapsed && 'sr-only')}>
                        {label}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** Shimmer rows shown while the role is still loading. */
function NavSkeleton({ collapsed }: { collapsed: boolean }) {
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      {Array.from({ length: 7 }, (_, index) => (
        <div key={index} className={cn('skeleton h-11 rounded-2xl', collapsed ? 'mx-auto w-11' : 'w-full')} />
      ))}
    </div>
  );
}

/* ------------------------------ Sidebar ------------------------------ */

export interface SidebarProps {
  /** The signed-in user's role. While null the menu shows loading rows. */
  role: UserRole | null;
  /** The gym whose logo is shown. Falls back to the Fitness SCNZ files. */
  gym?: LogoGym | null;
  className?: string;
}

/**
 * Dashboard navigation.
 * Desktop (lg and up): soft-black collapsible sidebar with a lime indicator that slides between items.
 * Phones and tablets: a bottom tab bar with the main pages plus a "More" drawer with the full menu.
 * Place it as the first child of a flex row; give the main column `min-w-0 flex-1` and SIDEBAR_MOBILE_PADDING_CLASS.
 */
export function Sidebar({ role, gym, className }: SidebarProps) {
  const pathname = usePathname();
  const reduceMotion = useReducedMotion();
  const indicatorBase = useId();
  const transition = useIndicatorTransition();

  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);

  // Restore the saved collapse choice after mount so the server and first client render match.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(COLLAPSE_STORAGE_KEY) === '1') setCollapsed(true);
    } catch {
      // Storage can be blocked; the sidebar then simply starts expanded.
    }
  }, []);

  // Close the drawer whenever the page changes.
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  const toggleCollapsed = useCallback((): void => {
    setCollapsed((previous) => {
      const next = !previous;
      try {
        window.localStorage.setItem(COLLAPSE_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignore blocked storage.
      }
      return next;
    });
  }, []);

  const groups = useMemo(() => getNavGroups(role), [role]);
  const visibleItems = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const activeKey = resolveNavItem(pathname, visibleItems)?.key ?? null;

  const tabs = useMemo(() => {
    if (!role) return [];
    return MOBILE_TAB_KEYS[role]
      .map((key) => visibleItems.find((item) => item.key === key))
      .filter((item): item is NavItem => item !== undefined);
  }, [role, visibleItems]);
  const moreActive = activeKey !== null && !tabs.some((tab) => tab.key === activeKey);

  const homeHref = getHomeHref(role);
  const CollapseIcon = collapsed ? ChevronRight : ChevronLeft;

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={cn(
          'surface-dark sticky top-0 hidden h-dvh shrink-0 flex-col border-e border-white/10 bg-soft-black text-white lg:flex',
          'transition-[width] duration-300 ease-out-expo',
          collapsed ? 'w-[5.5rem]' : 'w-72',
          className,
        )}
      >
        <div className={cn('flex h-20 shrink-0 items-center gap-2', collapsed ? 'justify-center px-2' : 'justify-between px-4')}>
          <Link
            href={homeHref}
            aria-label={gym?.name ?? t('nav.dashboard')}
            className="inline-flex min-w-0 items-center rounded-xl"
          >
            {collapsed ? (
              <Logo variant="mark" size="md" gym={gym} priority />
            ) : (
              <Logo variant="lockup" size="md" gym={gym} priority />
            )}
          </Link>
          {!collapsed && (
            <button suppressHydrationWarning
              type="button"
              onClick={toggleCollapsed}
              aria-label={COLLAPSE_LABEL}
              aria-expanded={true}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-white/10 text-muted-gray transition-colors duration-300 ease-out-expo hover:border-accent hover:text-accent"
            >
              <CollapseIcon className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {collapsed && (
          <div className="flex justify-center pb-3">
            <button suppressHydrationWarning
              type="button"
              onClick={toggleCollapsed}
              aria-label={t('actions.openMenu')}
              aria-expanded={false}
              className="inline-flex size-9 items-center justify-center rounded-full border border-white/10 text-muted-gray transition-colors duration-300 ease-out-expo hover:border-accent hover:text-accent"
            >
              <CollapseIcon className="size-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <nav aria-label={MENU_LABEL} className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-2">
          {role ? (
            <NavLinkList groups={groups} activeKey={activeKey} collapsed={collapsed} indicatorId={`${indicatorBase}-side`} />
          ) : (
            <NavSkeleton collapsed={collapsed} />
          )}
        </nav>

        <div className={cn('shrink-0 border-t border-white/10 px-4 py-4', collapsed && 'hidden')}>
          <PoweredByGymora />
        </div>
      </aside>

      {/* Phone and tablet tab bar */}
      <nav
        aria-label={MENU_LABEL}
        className="surface-dark fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-soft-black/90 pb-[env(safe-area-inset-bottom)] text-white backdrop-blur-xl lg:hidden"
      >
        <ul className="mx-auto flex max-w-xl items-stretch justify-around px-2 pt-2">
          {tabs.map((tab) => {
            const active = tab.key === activeKey;
            const Icon = tab.icon;
            return (
              <li key={tab.key} className="min-w-0 flex-1">
                <Link
                  href={tab.href}
                  aria-current={active ? 'page' : undefined}
                  className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-2xl px-1 pb-2 text-[11px] font-medium"
                >
                  <span className="relative flex h-8 w-14 items-center justify-center">
                    {active && (
                      <motion.span
                        layoutId={`${indicatorBase}-tab`}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-full bg-accent"
                        transition={transition}
                      />
                    )}
                    <Icon
                      className={cn('relative z-10 size-5', active ? 'text-accent-ink' : 'text-muted-gray')}
                      aria-hidden="true"
                    />
                  </span>
                  <span className={cn('max-w-full truncate leading-tight', active ? 'text-white' : 'text-muted-gray')}>
                    {t(tab.labelKey)}
                  </span>
                </Link>
              </li>
            );
          })}
          {role && (
            <li className="min-w-0 flex-1">
              <button suppressHydrationWarning
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-haspopup="dialog"
                aria-expanded={drawerOpen}
                className="flex min-h-14 w-full flex-col items-center justify-center gap-1 rounded-2xl px-1 pb-2 text-[11px] font-medium"
              >
                <span className="relative flex h-8 w-14 items-center justify-center">
                  {moreActive && (
                    <motion.span
                      layoutId={`${indicatorBase}-tab`}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full bg-accent"
                      transition={reduceMotion ? { duration: 0 } : { duration: 0.4, ease: EASE_OUT_EXPO }}
                    />
                  )}
                  <Ellipsis
                    className={cn('relative z-10 size-5', moreActive ? 'text-accent-ink' : 'text-muted-gray')}
                    aria-hidden="true"
                  />
                </span>
                <span className={cn('max-w-full truncate leading-tight', moreActive ? 'text-white' : 'text-muted-gray')}>
                  {t('actions.more')}
                </span>
              </button>
            </li>
          )}
          {!role && (
            <li className="flex flex-1 items-center justify-center py-3" aria-hidden="true">
              <span className="skeleton h-8 w-full max-w-xs rounded-full" />
            </li>
          )}
        </ul>
      </nav>

      {/* Full menu drawer (bottom sheet on phones) */}
      <Modal
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={t('site.nav.menu')}
        label={gym?.name}
        variant="drawer"
        size="sm"
        footer={<PoweredByGymora />}
      >
        <nav aria-label={t('site.nav.menu')} className="surface-dark rounded-3xl bg-soft-black p-3 text-white">
          <NavLinkList
            groups={groups}
            activeKey={activeKey}
            collapsed={false}
            indicatorId={`${indicatorBase}-drawer`}
            onNavigate={() => setDrawerOpen(false)}
          />
        </nav>
      </Modal>
    </>
  );
}
