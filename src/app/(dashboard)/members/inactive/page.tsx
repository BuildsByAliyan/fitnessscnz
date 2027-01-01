'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle, Phone, RotateCcw, Search, ShieldAlert, UserX } from 'lucide-react';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Table, type SortState, type TableColumn } from '@/components/ui/Table';
import { DEFAULT_SETTINGS, MEMBER_TYPE_LABELS } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { inactiveDays } from '@/lib/attendance';
import { createClient } from '@/lib/supabase/client';
import { buildTelLink, buildWhatsAppLink, cn, formatDate, todayKarachi } from '@/lib/utils';
import type { Member, MemberType } from '@/types/member';

/* ------------------------------ Constants ------------------------------ */

const MEMBER_COLUMNS =
  'id, gym_id, roll_no, type, name, guardian_name, phone, whatsapp, cnic, address, dob, gender, emergency_contact_name, emergency_contact_phone, medical_note, photo_url, package_id, batch_id, belt, join_date, expiry_date, status, last_attendance_date, inactive_since, inactive_reason, auto_inactive_exempt, notes, created_at, updated_at';

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;

type TypeTab = MemberType | 'all';

const TABS: ReadonlyArray<{ key: TypeTab; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'gym', label: MEMBER_TYPE_LABELS.gym },
  { key: 'karate', label: MEMBER_TYPE_LABELS.karate },
];

/** Table column key -> database column used for server-side sorting. */
const SORT_COLUMNS: Record<string, string> = {
  member: 'name',
  last_visit: 'last_attendance_date',
  inactive_since: 'inactive_since',
};

/* ------------------------------ Helpers ------------------------------ */

/** Removes characters that have a meaning inside a PostgREST filter expression. */
function sanitizeSearch(raw: string): string {
  return raw.replace(/[,()%*\\"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState<T>(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

/** Keeps clicks on the quick-action buttons inside their own group. */
function RowActions({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex items-center justify-end gap-1"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  );
}

/** "Reactivate" opens the fees flow for this member. The roll number and all history stay the same. */
function reactivateHref(memberId: string): string {
  return `/fees?member=${encodeURIComponent(memberId)}&reactivate=1`;
}

/* ------------------------------ Page ------------------------------ */

export default function InactiveMembersPage() {
  const { profile, role, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;

  const [tab, setTab] = useState<TypeTab>('all');
  const [search, setSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [sort, setSort] = useState<SortState | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [afterDays, setAfterDays] = useState<number>(DEFAULT_SETTINGS.inactive_after_days);

  const requestRef = useRef<number>(0);
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);

  const load = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    const requestId = ++requestRef.current;
    setLoading(true);

    const supabase = createClient();
    let query = supabase
      .from('members')
      .select(MEMBER_COLUMNS, { count: 'exact' })
      .eq('gym_id', gymId)
      .eq('status', 'inactive');

    if (tab !== 'all') query = query.eq('type', tab);

    const term = sanitizeSearch(debouncedSearch);
    if (term) query = query.or(`name.ilike.%${term}%,roll_no.ilike.%${term}%,phone.ilike.%${term}%`);

    const sortColumn = sort ? SORT_COLUMNS[sort.key] : undefined;
    if (sort && sortColumn) {
      query = query.order(sortColumn, { ascending: sort.direction === 'asc', nullsFirst: false });
    } else {
      // Newest inactive members first.
      query = query.order('inactive_since', { ascending: false, nullsFirst: false });
    }

    const from = (page - 1) * PAGE_SIZE;
    const { data, count, error: queryError } = await query.order('roll_no', { ascending: true }).range(from, from + PAGE_SIZE - 1);

    // A newer request has started: drop this answer.
    if (requestId !== requestRef.current) return;

    if (queryError) {
      setError('Could not load inactive members. Check your connection and try again.');
      setLoading(false);
      return;
    }

    setMembers((data ?? []) as unknown as Member[]);
    setTotal(count ?? 0);
    setError(null);
    setLoading(false);
  }, [gymId, tab, debouncedSearch, sort, page]);

  useEffect(() => {
    void load();
  }, [load]);

  // The number of days of the rule, for the page hint.
  useEffect(() => {
    if (!gymId) return;
    let cancelled = false;
    void createClient()
      .from('settings')
      .select('inactive_after_days')
      .eq('gym_id', gymId)
      .maybeSingle()
      .then(({ data }) => {
        const days = (data as { inactive_after_days?: number } | null)?.inactive_after_days;
        if (!cancelled && typeof days === 'number') setAfterDays(days);
      });
    return () => {
      cancelled = true;
    };
  }, [gymId]);

  // A new search starts on page 1.
  const previousSearch = useRef<string>(debouncedSearch);
  useEffect(() => {
    if (previousSearch.current !== debouncedSearch) {
      previousSearch.current = debouncedSearch;
      setPage(1);
    }
  }, [debouncedSearch]);

  const isFiltered = tab !== 'all' || search.trim().length > 0;

  const columns: TableColumn<Member>[] = (() => {
    const today = todayKarachi();
    return [
      {
        key: 'member',
        header: 'Member',
        primary: true,
        sortable: true,
        className: 'min-w-[14rem]',
        cell: (member) => (
          <div className="flex min-w-0 items-center gap-3">
            <MemberAvatar name={member.name} photoUrl={member.photo_url} />
            <div className="min-w-0">
              <p className="truncate font-semibold">{member.name}</p>
              <p className="font-mono text-[13px] tabular-nums text-accent">{member.roll_no}</p>
            </div>
          </div>
        ),
      },
      {
        key: 'type',
        header: 'Type',
        cell: (member) => <Badge variant="outline">{MEMBER_TYPE_LABELS[member.type]}</Badge>,
      },
      {
        key: 'last_visit',
        header: t('members.lastVisit'),
        sortable: true,
        mono: true,
        cell: (member) => (member.last_attendance_date ? formatDate(member.last_attendance_date) : t('members.never')),
      },
      {
        key: 'days_absent',
        header: 'Days absent',
        mono: true,
        cell: (member) => {
          const days = inactiveDays(member, today);
          return (
            <Badge variant="inactive" size="sm">
              {days} {days === 1 ? 'day' : 'days'}
            </Badge>
          );
        },
      },
      {
        key: 'inactive_since',
        header: 'Inactive since',
        sortable: true,
        mono: true,
        cell: (member) => formatDate(member.inactive_since),
      },
      {
        key: 'reason',
        header: 'Reason',
        hideOnMobile: true,
        className: 'min-w-[12rem]',
        cell: (member) => <span className="text-muted">{member.inactive_reason ?? '-'}</span>,
      },
      {
        key: 'actions',
        header: 'Quick actions',
        align: 'end',
        mobileLabel: 'Actions',
        cell: (member) => {
          const tel = buildTelLink(member.phone);
          const whatsapp = buildWhatsAppLink(member.whatsapp ?? member.phone);
          return (
            <RowActions label={`Quick actions for ${member.name}`}>
              {tel && (
                <Button href={tel} variant="ghost" size="sm" iconOnly icon={<Phone className="size-4" />} aria-label={`${t('actions.call')} ${member.name}`} magnetic={false} />
              )}
              {whatsapp && (
                <Button
                  href={whatsapp}
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="ghost"
                  size="sm"
                  iconOnly
                  icon={<MessageCircle className="size-4" />}
                  aria-label={`${t('actions.whatsapp')} ${member.name}`}
                  magnetic={false}
                />
              )}
              <Button
                href={reactivateHref(member.id)}
                variant="primary"
                size="sm"
                arrow={false}
                magnetic={false}
                icon={<RotateCcw className="size-4" aria-hidden="true" />}
                aria-label={`${t('actions.reactivate')}: ${member.name}`}
              >
                {t('actions.reactivate')}
              </Button>
            </RowActions>
          );
        },
      },
    ];
  })();

  /* Trainers do not manage members (the sidebar hides this page, the middleware redirects them). */
  if (!authLoading && role === 'trainer') {
    return (
      <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
        <ShieldAlert className="size-8 text-accent" aria-hidden="true" />
        <h1 className="text-xl font-semibold tracking-display">Members are managed by the owner and reception</h1>
        <Button href="/attendance" variant="secondary" size="md" arrow={false} magnetic={false}>
          {t('nav.attendance')}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('members.inactiveTitle')}</h1>
          <p className="mt-2 max-w-2xl text-muted">{t('members.inactiveHint', { days: afterDays })}</p>
          <p className="mt-1 text-sm text-muted" aria-live="polite">
            {loading && members.length === 0
              ? t('states.loading')
              : `${total} inactive ${total === 1 ? 'member' : 'members'}${isFiltered ? ' match your filters' : ''}`}
          </p>
        </div>
        <Button href="/members/at-risk" variant="secondary" size="md" arrow={false} magnetic={false} icon={<UserX className="size-4" aria-hidden="true" />}>
          {t('nav.atRisk')}
        </Button>
      </header>

      <section aria-label="Filters" className="flex flex-col gap-4 rounded-3xl border border-border/40 bg-surface p-4 sm:p-5">
        <div role="tablist" aria-label="Member type" className="grid w-full max-w-md grid-cols-3 gap-1.5 rounded-full bg-tile p-1.5">
          {TABS.map((item) => {
            const selected = tab === item.key;
            return (
              <button suppressHydrationWarning
                key={item.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setTab(item.key);
                  setPage(1);
                }}
                className={cn(
                  'h-10 rounded-full text-sm font-semibold transition-colors duration-300 ease-out-expo',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  selected ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text',
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="max-w-xl">
          <Input
            label={t('actions.search')}
            type="search"
            leftIcon={<Search />}
            value={search}
            placeholder={t('members.searchPlaceholder')}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        {isFiltered && (
          <div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              arrow={false}
              magnetic={false}
              onClick={() => {
                setTab('all');
                setSearch('');
                setPage(1);
              }}
            >
              {t('actions.reset')}
            </Button>
          </div>
        )}
      </section>

      <Table<Member>
        caption={t('members.inactiveTitle')}
        columns={columns}
        rows={members}
        getRowId={(member) => member.id}
        loading={loading || authLoading}
        error={error}
        onRetry={() => void load()}
        filtered={isFiltered}
        emptyTitle="No inactive members"
        emptyHint="Everyone on the list is coming to the gym. Members who stay away for the set number of days will show up here."
        pagination={{ page, pageSize: PAGE_SIZE, total, onPageChange: setPage }}
        sort={sort}
        onSortChange={(next) => {
          setSort(next);
          setPage(1);
        }}
      />
    </div>
  );
}
