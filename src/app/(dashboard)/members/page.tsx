'use client';

import { FEATURES } from '@/constants/config';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, IdCard, MessageCircle, Phone, Search, ShieldAlert, UserPlus, Wallet, X } from 'lucide-react';
import { toast } from 'sonner';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { Badge, memberStatusVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select, type SelectOption } from '@/components/ui/Input';
import { Table, type SortState, type TableColumn } from '@/components/ui/Table';
import {
  EXPIRING_SOON_DAYS,
  GENDER_LABELS,
  GENDERS,
  MEMBER_STATUS_LABELS,
  MEMBER_STATUSES,
  MEMBER_TYPE_LABELS,
} from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import { buildTelLink, buildWhatsAppLink, cn, daysBetween, formatDate, formatClock, todayKarachi } from '@/lib/utils';
import type { Batch, Gender, MemberStatus, MemberType, MemberWithRelations } from '@/types/member';

/* ------------------------------ Constants ------------------------------ */

const MEMBER_COLUMNS =
  'id, gym_id, roll_no, type, name, guardian_name, phone, whatsapp, cnic, address, dob, gender, emergency_contact_name, emergency_contact_phone, medical_note, photo_url, package_id, batch_id, belt, join_date, expiry_date, status, last_attendance_date, inactive_since, inactive_reason, auto_inactive_exempt, notes, created_at, updated_at';
const MEMBER_SELECT = `${MEMBER_COLUMNS}, package:packages(*), batch:batches(*)`;
const MEMBER_SELECT_FEES_DUE = `${MEMBER_SELECT}, fees!inner(status)`;

const PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 300;
/** CSV export reads the list in chunks of this size, up to EXPORT_MAX_ROWS rows. */
const EXPORT_CHUNK = 500;
const EXPORT_MAX_ROWS = 10_000;

type TypeTab = MemberType | 'all';

const TABS: ReadonlyArray<{ key: TypeTab; label: string }> = FEATURES.karate
  ? [
      { key: 'all', label: 'All' },
      { key: 'gym', label: MEMBER_TYPE_LABELS.gym },
      { key: 'karate', label: MEMBER_TYPE_LABELS.karate },
    ]
  : [{ key: 'all', label: 'All members' }];

/** Table column key -> database column used for server-side sorting. */
const SORT_COLUMNS: Record<string, string> = {
  member: 'name',
  status: 'status',
  expiry: 'expiry_date',
  last_visit: 'last_attendance_date',
  joined: 'join_date',
};

interface ListFilters {
  tab: TypeTab;
  status: MemberStatus | 'all';
  batchId: string;
  /** Only used on the Karate tab. The gym is for men only, so a gender filter makes no sense there. */
  gender: Gender | 'all';
  feesDue: boolean;
  search: string;
}

const INITIAL_FILTERS: ListFilters = { tab: 'all', status: 'all', batchId: 'all', gender: 'all', feesDue: false, search: '' };

/* ------------------------------ Helpers ------------------------------ */

/** Removes characters that have a meaning inside a PostgREST filter expression. */
function sanitizeSearch(raw: string): string {
  return raw.replace(/[,()%*\\"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

/** Spreadsheet programs run text that starts with these characters as a formula, so they get a leading quote. */
function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

function buildCsv(members: readonly MemberWithRelations[]): string {
  const header = [
    'Roll no',
    'Name',
    'Type',
    'Gender',
    'Status',
    'Phone',
    'WhatsApp',
    'Guardian',
    'Package',
    'Batch',
    'Belt',
    'Joined',
    'Expiry',
    'Last visit',
  ];
  const lines = members.map((member) =>
    [
      member.roll_no,
      member.name,
      MEMBER_TYPE_LABELS[member.type],
      // Gender is only recorded for karate students.
      member.type === 'karate' && member.gender ? GENDER_LABELS[member.gender] : '',
      MEMBER_STATUS_LABELS[member.status],
      member.phone,
      member.whatsapp,
      member.guardian_name,
      member.package?.name,
      member.batch?.name,
      member.belt,
      member.join_date,
      member.expiry_date,
      member.last_attendance_date,
    ]
      .map(csvCell)
      .join(','),
  );
  // The BOM makes Excel read the file as UTF-8, so names with special characters stay readable.
  return `﻿${[header.map(csvCell).join(','), ...lines].join('\r\n')}`;
}

function downloadCsv(content: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState<T>(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

/** Keeps clicks on the quick-action buttons from also opening the member (the whole row is clickable). */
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

/** One active filter with a button that removes it. */
function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <li>
      <button suppressHydrationWarning
        type="button"
        onClick={onRemove}
        aria-label={`Remove filter: ${label}`}
        className={cn(
          'inline-flex h-9 items-center gap-2 rounded-full bg-accent/15 pl-4 pr-3 text-sm font-medium text-text transition-colors duration-300 ease-out-expo hover:bg-accent/25',
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        )}
      >
        {label}
        <X className="size-4" aria-hidden="true" />
      </button>
    </li>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function MembersPage() {
  const router = useRouter();
  const { profile, role, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;

  const [filters, setFilters] = useState<ListFilters>(INITIAL_FILTERS);
  const [page, setPage] = useState<number>(1);
  const [sort, setSort] = useState<SortState | null>(null);
  const [members, setMembers] = useState<MemberWithRelations[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [exporting, setExporting] = useState<boolean>(false);

  const requestRef = useRef<number>(0);
  const debouncedSearch = useDebouncedValue(filters.search, SEARCH_DEBOUNCE_MS);

  /** Builds the list query for the current filters. Used by the table and by the CSV export. */
  const buildQuery = useCallback(
    (from: number, to: number) => {
      const supabase = createClient();
      let query = supabase
        .from('members')
        .select(filters.feesDue ? MEMBER_SELECT_FEES_DUE : MEMBER_SELECT, { count: 'exact' })
        .eq('gym_id', gymId ?? '');

      if (filters.tab !== 'all') query = query.eq('type', filters.tab);
      if (filters.status !== 'all') query = query.eq('status', filters.status);
      if (filters.batchId !== 'all') query = query.eq('batch_id', filters.batchId);
      if (filters.tab === 'karate' && filters.gender !== 'all') query = query.eq('gender', filters.gender);
      if (filters.feesDue) query = query.in('fees.status', ['unpaid', 'partial']);

      const term = sanitizeSearch(debouncedSearch);
      if (term) query = query.or(`name.ilike.%${term}%,roll_no.ilike.%${term}%,phone.ilike.%${term}%`);

      const sortColumn = sort ? SORT_COLUMNS[sort.key] : undefined;
      if (sort && sortColumn) {
        query = query.order(sortColumn, { ascending: sort.direction === 'asc', nullsFirst: false });
      }
      return query.order('created_at', { ascending: false }).order('roll_no', { ascending: false }).range(from, to);
    },
    [gymId, filters.tab, filters.status, filters.batchId, filters.gender, filters.feesDue, debouncedSearch, sort],
  );

  const load = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    const requestId = ++requestRef.current;
    setLoading(true);

    const from = (page - 1) * PAGE_SIZE;
    const { data, count, error: queryError } = await buildQuery(from, from + PAGE_SIZE - 1);
    if (requestId !== requestRef.current) return;

    if (queryError) {
      setError('Could not load members. Check your connection and try again.');
      setLoading(false);
      return;
    }
    const rows = ((data ?? []) as unknown as Array<MemberWithRelations & { fees?: unknown }>).map((row) => {
      const { fees: _fees, ...member } = row;
      void _fees;
      return member as MemberWithRelations;
    });
    setMembers(rows);
    setTotal(count ?? 0);
    setError(null);
    setLoading(false);
  }, [gymId, page, buildQuery]);

  useEffect(() => {
    void load();
  }, [load]);

  // Batches for the batch filter.
  useEffect(() => {
    if (!gymId) return;
    let cancelled = false;
    void createClient()
      .from('batches')
      .select('*')
      .eq('gym_id', gymId)
      .eq('is_active', true)
      .order('start_time', { ascending: true })
      .then(({ data }) => {
        if (!cancelled) setBatches((data ?? []) as Batch[]);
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

  const patchFilters = (patch: Partial<ListFilters>): void => {
    setFilters((current) => ({ ...current, ...patch }));
    setPage(1);
  };

  const batchOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'all', label: 'All batches' },
      ...batches
        .filter((batch) => filters.tab === 'all' || batch.type === filters.tab)
        .map((batch) => ({
          value: batch.id,
          label: `${batch.name} (${formatClock(batch.start_time)} - ${formatClock(batch.end_time)})`,
        })),
    ],
    [batches, filters.tab],
  );

  const statusOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'all', label: 'All statuses' },
      ...MEMBER_STATUSES.map((status) => ({ value: status, label: MEMBER_STATUS_LABELS[status] })),
    ],
    [],
  );

  const genderOptions = useMemo<SelectOption[]>(
    () => [{ value: 'all', label: 'All genders' }, ...GENDERS.map((gender) => ({ value: gender, label: GENDER_LABELS[gender] }))],
    [],
  );

  const showGenderFilter = filters.tab === 'karate';

  const chips: Array<{ key: string; label: string; remove: () => void }> = [];
  if (filters.tab !== 'all') chips.push({ key: 'tab', label: MEMBER_TYPE_LABELS[filters.tab], remove: () => patchFilters({ tab: 'all', batchId: 'all', gender: 'all' }) });
  if (filters.status !== 'all') chips.push({ key: 'status', label: MEMBER_STATUS_LABELS[filters.status], remove: () => patchFilters({ status: 'all' }) });
  if (showGenderFilter && filters.gender !== 'all') chips.push({ key: 'gender', label: GENDER_LABELS[filters.gender], remove: () => patchFilters({ gender: 'all' }) });
  if (filters.batchId !== 'all') {
    const batch = batches.find((item) => item.id === filters.batchId);
    chips.push({ key: 'batch', label: batch ? batch.name : 'Batch', remove: () => patchFilters({ batchId: 'all' }) });
  }
  if (filters.feesDue) chips.push({ key: 'fees', label: 'Fees due', remove: () => patchFilters({ feesDue: false }) });
  if (filters.search.trim()) chips.push({ key: 'search', label: `Search: ${filters.search.trim()}`, remove: () => patchFilters({ search: '' }) });

  const isFiltered =
    filters.tab !== 'all' ||
    filters.status !== 'all' ||
    filters.batchId !== 'all' ||
    filters.feesDue ||
    filters.search.trim().length > 0;

  const exportCsv = async (): Promise<void> => {
    if (!gymId || exporting) return;
    setExporting(true);
    try {
      const all: MemberWithRelations[] = [];
      for (let from = 0; from < EXPORT_MAX_ROWS; from += EXPORT_CHUNK) {
        const { data, error: chunkError } = await buildQuery(from, from + EXPORT_CHUNK - 1);
        if (chunkError) throw new Error(chunkError.message);
        const rows = ((data ?? []) as unknown as Array<MemberWithRelations & { fees?: unknown }>).map((row) => {
          const { fees: _fees, ...member } = row;
          void _fees;
          return member as MemberWithRelations;
        });
        all.push(...rows);
        if (rows.length < EXPORT_CHUNK) break;
      }
      if (all.length === 0) {
        toast.info('There are no members to export.');
        return;
      }
      downloadCsv(buildCsv(all), `members-${todayKarachi()}.csv`);
      toast.success(`Exported ${all.length} member${all.length === 1 ? '' : 's'}.`);
    } catch {
      toast.error('Could not export the members. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const columns = useMemo<TableColumn<MemberWithRelations>[]>(() => {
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
        cell: (member) => (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge variant="outline">{MEMBER_TYPE_LABELS[member.type]}</Badge>
            {member.type === 'karate' && member.gender ? (
              <span className="text-[13px] text-muted">{GENDER_LABELS[member.gender]}</span>
            ) : null}
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        sortable: true,
        cell: (member) => {
          const daysLeft = member.expiry_date ? daysBetween(today, member.expiry_date) : null;
          const expiringSoon = member.status === 'active' && daysLeft !== null && daysLeft >= 0 && daysLeft <= EXPIRING_SOON_DAYS;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={memberStatusVariant(member.status)} dot>
                {MEMBER_STATUS_LABELS[member.status]}
              </Badge>
              {expiringSoon && <Badge variant="expiring">Expires in {daysLeft}d</Badge>}
            </div>
          );
        },
      },
      {
        key: 'phone',
        header: 'Phone',
        mono: true,
        cell: (member) => member.phone,
      },
      {
        key: 'package',
        header: 'Package',
        hideOnMobile: true,
        cell: (member) => (
          <div className="min-w-0">
            <p className="truncate">{member.package?.name ?? '-'}</p>
            {member.batch && <p className="truncate text-[13px] text-muted">{member.batch.name}</p>}
          </div>
        ),
      },
      {
        key: 'expiry',
        header: 'Expiry',
        sortable: true,
        mono: true,
        cell: (member) => formatDate(member.expiry_date),
      },
      {
        key: 'last_visit',
        header: 'Last visit',
        sortable: true,
        mono: true,
        cell: (member) => (member.last_attendance_date ? formatDate(member.last_attendance_date) : t('members.never')),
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
                href={`/fees?member=${member.id}`}
                variant="ghost"
                size="sm"
                iconOnly
                icon={<Wallet className="size-4" />}
                aria-label={`${t('actions.receiveFees')}: ${member.name}`}
                magnetic={false}
              />
              <Button
                href={`/members/${member.id}/card`}
                variant="ghost"
                size="sm"
                iconOnly
                icon={<IdCard className="size-4" />}
                aria-label={`${t('members.card')}: ${member.name}`}
                magnetic={false}
              />
            </RowActions>
          );
        },
      },
    ];
  }, []);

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
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('members.title')}</h1>
          <p className="mt-2 text-muted" aria-live="polite">
            {loading && members.length === 0
              ? t('states.loading')
              : `${total} ${total === 1 ? 'member' : 'members'}${isFiltered ? ' match your filters' : ''}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            variant="secondary"
            size="md"
            arrow={false}
            magnetic={false}
            loading={exporting}
            icon={<Download className="size-4" aria-hidden="true" />}
            onClick={() => void exportCsv()}
          >
            Export CSV
          </Button>
          <Button href="/members/new" variant="primary" size="md">
            {t('nav.addMember')}
          </Button>
        </div>
      </header>

      <section aria-label="Filters" className="flex flex-col gap-4 rounded-3xl border border-border/40 bg-surface p-4 sm:p-5">
        <div role="tablist" aria-label="Member type" className="grid w-full max-w-md grid-cols-3 gap-1.5 rounded-full bg-tile p-1.5">
          {TABS.map((tab) => {
            const selected = filters.tab === tab.key;
            return (
              <button suppressHydrationWarning
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => patchFilters({ tab: tab.key, batchId: 'all', gender: 'all' })}
                className={cn(
                  'h-10 rounded-full text-sm font-semibold transition-colors duration-300 ease-out-expo',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  selected ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text',
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          className={cn(
            'grid gap-3 md:grid-cols-2',
            showGenderFilter ? 'xl:grid-cols-[2fr_1fr_1fr_1.4fr_auto]' : 'xl:grid-cols-[2fr_1fr_1.4fr_auto]',
          )}
        >
          <Input
            label={t('actions.search')}
            type="search"
            leftIcon={<Search />}
            value={filters.search}
            placeholder={t('members.searchPlaceholder')}
            onChange={(event) => setFilters((current) => ({ ...current, search: event.target.value }))}
          />
          <Select
            label="Status"
            options={statusOptions}
            value={filters.status}
            onChange={(event) => patchFilters({ status: event.target.value as MemberStatus | 'all' })}
          />
          {showGenderFilter && (
            <Select
              label="Gender"
              options={genderOptions}
              value={filters.gender}
              onChange={(event) => patchFilters({ gender: event.target.value as Gender | 'all' })}
            />
          )}
          <Select
            label="Batch"
            options={batchOptions}
            value={filters.batchId}
            onChange={(event) => patchFilters({ batchId: event.target.value })}
          />
          <button suppressHydrationWarning
            type="button"
            aria-pressed={filters.feesDue}
            onClick={() => patchFilters({ feesDue: !filters.feesDue })}
            className={cn(
              'flex h-14 items-center justify-center gap-2 rounded-input border px-5 text-sm font-semibold transition-colors duration-300 ease-out-expo',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
              filters.feesDue
                ? 'border-accent bg-accent text-accent-ink'
                : 'border-border-gray/60 bg-tile text-white hover:border-border-gray',
            )}
          >
            <Wallet className="size-4" aria-hidden="true" />
            Fees due
          </button>
        </div>

        {isFiltered && (
          <div className="flex flex-wrap items-center gap-2">
            <ul aria-label="Active filters" className="flex flex-wrap items-center gap-2">
              {chips.map((chip) => (
                <FilterChip key={chip.key} label={chip.label} onRemove={chip.remove} />
              ))}
            </ul>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              arrow={false}
              magnetic={false}
              onClick={() => {
                setFilters(INITIAL_FILTERS);
                setPage(1);
              }}
            >
              {t('actions.reset')}
            </Button>
          </div>
        )}
      </section>

      <Table<MemberWithRelations>
        caption="Members"
        columns={columns}
        rows={members}
        getRowId={(member) => member.id}
        loading={loading || authLoading}
        error={error}
        onRetry={() => void load()}
        filtered={isFiltered}
        emptyAction={
          <Button href="/members/new" variant="primary" size="md" icon={<UserPlus className="size-4" aria-hidden="true" />}>
            {t('nav.addMember')}
          </Button>
        }
        pagination={{ page, pageSize: PAGE_SIZE, total, onPageChange: setPage }}
        sort={sort}
        onSortChange={(next) => {
          setSort(next);
          setPage(1);
        }}
        onRowClick={(member) => router.push(`/members/${member.id}`)}
      />
    </div>
  );
}
