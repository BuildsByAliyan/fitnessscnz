'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, CalendarClock, Medal, Search, Swords, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { StatCard, WidgetCard, WidgetRowsSkeleton, WidgetState } from '@/components/dashboard/StatCard';
import { MemberForm } from '@/components/forms/MemberForm';
import { Badge, memberStatusVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select, type SelectOption } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Table, type TableColumn } from '@/components/ui/Table';
import { BELTS, GENDER_LABELS, GENDERS, MEMBER_STATUS_LABELS } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import { cn, formatDate, formatPKR, todayKarachi } from '@/lib/utils';
import type { BeltKey, Batch, Gender, Member, MemberStatus, Package } from '@/types/member';

/*
 * Karate overview: every student (boys and girls) with a gender chip, belt chip, batch and coach, how many students
 * wear each belt, this month's karate money (owner only) and a quick "add student" drawer that reuses the member
 * form. The list can be filtered by belt, batch, gender and status. On phones the table turns into cards.
 */

const FETCH_PAGE = 1000;
const MAX_PAGES = 5;

const STUDENT_SELECT =
  'id, roll_no, name, photo_url, gender, belt, status, batch_id, expiry_date, last_attendance_date, join_date, batch:batches(id, name, coach_id)';

const NO_BATCH = 'none';
const ALL = 'all';

interface StudentBatch {
  id: string;
  name: string;
  coach_id: string | null;
}

interface Student {
  id: string;
  roll_no: string;
  name: string;
  photo_url: string | null;
  gender: Gender | null;
  belt: BeltKey | null;
  status: MemberStatus;
  batch_id: string | null;
  expiry_date: string | null;
  last_attendance_date: string | null;
  join_date: string;
  batch: StudentBatch | null;
}

interface KarateMoney {
  income: number;
  expenses: number;
  profit: number;
}

interface Overview {
  students: Student[];
  /** Coach names by profile id. Empty when the role may not read profiles; the coach column then shows a dash. */
  coachNames: Record<string, string>;
  upcomingExams: number;
  promotionsThisMonth: number;
  money: KarateMoney | null;
}

type StatusFilter = 'active' | 'inactive' | 'all';

const GENDER_OPTIONS: readonly SelectOption[] = [
  { value: ALL, label: 'Boys and girls' },
  ...GENDERS.map((gender) => ({ value: gender, label: gender === 'male' ? 'Boys and men' : 'Girls and women' })),
];

const STATUS_OPTIONS: readonly SelectOption[] = [
  { value: 'active', label: 'Active students' },
  { value: 'inactive', label: 'Inactive students' },
  { value: 'all', label: 'All students' },
];

/* ------------------------------ Belt chip ------------------------------ */

function BeltChip({ belt, className }: { belt: BeltKey | null; className?: string }) {
  const info = BELTS.find((item) => item.key === belt);
  if (!info) return <span className="text-muted">-</span>;
  return (
    <span
      className={cn('inline-flex items-center rounded-full border border-white/10 px-3 py-1 text-[13px] font-semibold', className)}
      style={{ backgroundColor: info.color, color: info.ink }}
    >
      {info.label}
    </span>
  );
}

/** Small outlined chip with the student's gender. Old rows without a gender show a dash. */
function GenderChip({ gender }: { gender: Gender | null }) {
  if (!gender) return <span className="text-muted">-</span>;
  return (
    <Badge variant="outline" size="sm">
      {GENDER_LABELS[gender]}
    </Badge>
  );
}

/* ------------------------------ Data ------------------------------ */

function monthBounds(today: string): { from: string; to: string; year: number; month: number } {
  const [year, month] = today.split('-').map(Number);
  const y = year ?? 1970;
  const m = month ?? 1;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}`, year: y, month: m };
}

async function fetchStudents(gymId: string): Promise<Student[]> {
  const supabase = createClient();
  const students: Student[] = [];

  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const start = pageIndex * FETCH_PAGE;
    const { data, error } = await supabase
      .from('members')
      .select(STUDENT_SELECT)
      .eq('gym_id', gymId)
      .eq('type', 'karate')
      .order('roll_no', { ascending: true })
      .range(start, start + FETCH_PAGE - 1);
    if (error) throw new Error('students');

    const chunk = (data ?? []) as unknown as Array<Omit<Student, 'batch'> & { batch: Student['batch'] | StudentBatch[] }>;
    for (const row of chunk) {
      students.push({ ...row, batch: Array.isArray(row.batch) ? (row.batch[0] ?? null) : row.batch });
    }
    if (chunk.length < FETCH_PAGE) break;
  }
  return students;
}

/** Names of the coaches of the given batches. A role that cannot read profiles simply gets no names. */
async function fetchCoachNames(gymId: string, coachIds: readonly string[]): Promise<Record<string, string>> {
  if (coachIds.length === 0) return {};
  const { data, error } = await createClient().from('profiles').select('id, full_name').eq('gym_id', gymId).in('id', coachIds as string[]);
  if (error) return {};
  const names: Record<string, string> = {};
  for (const row of (data ?? []) as Array<{ id: string; full_name: string }>) names[row.id] = row.full_name;
  return names;
}

async function fetchOverview(gymId: string, isOwner: boolean): Promise<Overview> {
  const supabase = createClient();
  const today = todayKarachi();
  const bounds = monthBounds(today);

  const [students, upcoming, promotions, profit] = await Promise.all([
    fetchStudents(gymId),
    supabase
      .from('belt_exams')
      .select('id', { count: 'exact', head: true })
      .eq('gym_id', gymId)
      .eq('result', 'pending')
      .gte('date', today),
    supabase
      .from('belt_exams')
      .select('id', { count: 'exact', head: true })
      .eq('gym_id', gymId)
      .eq('result', 'pass')
      .gte('date', bounds.from)
      .lte('date', bounds.to),
    isOwner
      ? supabase
          .from('v_monthly_profit')
          .select('income_karate, expense_karate, profit_karate')
          .eq('gym_id', gymId)
          .eq('year', bounds.year)
          .eq('month', bounds.month)
          .maybeSingle()
      : Promise.resolve(null),
  ]);

  let money: KarateMoney | null = null;
  if (isOwner && profit && !profit.error) {
    const row = profit.data as { income_karate: number; expense_karate: number; profit_karate: number } | null;
    money = { income: row?.income_karate ?? 0, expenses: row?.expense_karate ?? 0, profit: row?.profit_karate ?? 0 };
  }

  const coachIds = Array.from(new Set(students.map((student) => student.batch?.coach_id).filter((id): id is string => Boolean(id))));
  const coachNames = await fetchCoachNames(gymId, coachIds);

  return {
    students,
    coachNames,
    upcomingExams: upcoming.count ?? 0,
    promotionsThisMonth: promotions.count ?? 0,
    money,
  };
}

/* ------------------------------ Money card ------------------------------ */

function MoneyBar({ label, value, max, tone }: { label: string; value: number; max: number; tone: 'accent' | 'muted' }) {
  const width = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="text-sm text-muted">{label}</span>
        <span className="font-mono text-base font-semibold tabular">{formatPKR(value)}</span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-tile">
        <div className={cn('h-full rounded-full', tone === 'accent' ? 'bg-accent' : 'bg-muted-gray')} style={{ width: `${width}%` }} />
      </div>
    </div>
  );
}

function KarateMoneyCard({ money, loading, error, onRetry }: { money: KarateMoney | null; loading: boolean; error: boolean; onRetry: () => void }) {
  const max = money ? Math.max(money.income, money.expenses) : 0;

  return (
    <WidgetCard
      title="Karate money this month"
      action={
        <Link
          href="/reports/profit"
          className="inline-flex shrink-0 items-center gap-1 rounded-full text-sm font-medium text-muted transition-colors duration-300 ease-out-expo hover:text-accent"
        >
          {t('actions.viewAll')}
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      }
    >
      {loading ? (
        <WidgetRowsSkeleton rows={2} />
      ) : error || !money ? (
        <WidgetState tone="error" title={t('states.error')} onRetry={onRetry} />
      ) : (
        <div className="flex flex-col gap-4">
          <MoneyBar label="Income" value={money.income} max={max} tone="accent" />
          <MoneyBar label="Expenses" value={money.expenses} max={max} tone="muted" />
          <div className="flex items-baseline justify-between gap-3 rounded-2xl bg-tile p-4">
            <span className="font-semibold">Profit</span>
            <span className={cn('font-mono text-2xl font-semibold tabular', money.profit < 0 ? 'text-danger' : 'text-accent')}>
              {formatPKR(money.profit)}
            </span>
          </div>
        </div>
      )}
    </WidgetCard>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function KarateOverviewPage() {
  const router = useRouter();
  const { profile, role, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const isOwner = role === 'owner';
  const canManage = role === 'owner' || role === 'admin';

  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState<string>('');
  const [status, setStatus] = useState<StatusFilter>('active');
  const [beltFilter, setBeltFilter] = useState<BeltKey | null>(null);
  const [batchFilter, setBatchFilter] = useState<string>(ALL);
  const [genderFilter, setGenderFilter] = useState<string>(ALL);

  const [addOpen, setAddOpen] = useState<boolean>(false);
  const [packages, setPackages] = useState<Package[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [formState, setFormState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');

  const requestRef = useRef<number>(0);

  const load = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const overview = await fetchOverview(gymId, isOwner);
      if (requestId !== requestRef.current) return;
      setData(overview);
      setError(null);
    } catch {
      if (requestId !== requestRef.current) return;
      setError('Could not load the karate students. Check your connection and try again.');
    }
    setLoading(false);
  }, [gymId, isOwner]);

  useEffect(() => {
    void load();
  }, [load]);

  /* The add-student form needs packages and batches; they are loaded the first time the drawer opens. */
  const openAdd = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    setAddOpen(true);
    if (formState === 'ready' || formState === 'loading') return;
    setFormState('loading');

    const supabase = createClient();
    const [packagesResult, batchesResult] = await Promise.all([
      supabase.from('packages').select('*').eq('gym_id', gymId).eq('is_active', true).order('sort_order', { ascending: true }),
      supabase.from('batches').select('*').eq('gym_id', gymId).eq('is_active', true).order('start_time', { ascending: true }),
    ]);

    if (packagesResult.error || batchesResult.error) {
      setFormState('error');
      return;
    }
    setPackages((packagesResult.data ?? []) as Package[]);
    setBatches((batchesResult.data ?? []) as Batch[]);
    setFormState('ready');
  }, [gymId, formState]);

  const students = useMemo<Student[]>(() => data?.students ?? [], [data]);

  const beltCounts = useMemo(() => {
    const counts = new Map<BeltKey, number>();
    for (const student of students) {
      if (student.status !== 'active' || !student.belt) continue;
      counts.set(student.belt, (counts.get(student.belt) ?? 0) + 1);
    }
    return counts;
  }, [students]);

  const activeCount = useMemo(() => students.filter((student) => student.status === 'active').length, [students]);
  const withoutBatch = useMemo(() => students.filter((student) => student.status === 'active' && !student.batch_id).length, [students]);

  const coachNames = data?.coachNames ?? {};

  /** Batch filter: every batch that has a student, plus "No batch" when some student has none. */
  const batchOptions = useMemo<SelectOption[]>(() => {
    const byId = new Map<string, string>();
    let hasUnassigned = false;
    for (const student of students) {
      if (student.batch) byId.set(student.batch.id, student.batch.name);
      else hasUnassigned = true;
    }
    const named = Array.from(byId, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
    return [{ value: ALL, label: 'All batches' }, ...named, ...(hasUnassigned ? [{ value: NO_BATCH, label: 'No batch' }] : [])];
  }, [students]);

  const visible = useMemo<Student[]>(() => {
    const term = search.trim().toLowerCase();
    return students.filter((student) => {
      if (status === 'active' && student.status !== 'active') return false;
      if (status === 'inactive' && student.status === 'active') return false;
      if (beltFilter && student.belt !== beltFilter) return false;
      if (genderFilter !== ALL && student.gender !== genderFilter) return false;
      if (batchFilter === NO_BATCH && student.batch_id !== null) return false;
      if (batchFilter !== ALL && batchFilter !== NO_BATCH && student.batch_id !== batchFilter) return false;
      if (term && !student.name.toLowerCase().includes(term) && !student.roll_no.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [students, search, status, beltFilter, genderFilter, batchFilter]);

  const isFiltered =
    search.trim().length > 0 || status !== 'active' || beltFilter !== null || genderFilter !== ALL || batchFilter !== ALL;
  const isLoading = loading || authLoading || !gymId;
  const beltOrder = (belt: BeltKey | null): number => BELTS.findIndex((item) => item.key === belt);

  const columns: TableColumn<Student>[] = [
    {
      key: 'student',
      header: 'Student',
      primary: true,
      className: 'min-w-[14rem]',
      sortValue: (student) => student.name.toLowerCase(),
      cell: (student) => (
        <div className="flex min-w-0 items-center gap-3">
          <MemberAvatar name={student.name} photoUrl={student.photo_url} />
          <div className="min-w-0">
            <p className="truncate font-semibold">{student.name}</p>
            <p className="font-mono text-[13px] tabular-nums text-accent">{student.roll_no}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'gender',
      header: 'Gender',
      sortValue: (student) => student.gender ?? '~',
      cell: (student) => <GenderChip gender={student.gender} />,
    },
    {
      key: 'belt',
      header: t('karate.currentBelt'),
      sortValue: (student) => beltOrder(student.belt),
      cell: (student) => <BeltChip belt={student.belt} />,
    },
    {
      key: 'batch',
      header: 'Batch',
      sortValue: (student) => student.batch?.name.toLowerCase() ?? '~',
      cell: (student) => (student.batch ? student.batch.name : <span className="text-muted">No batch</span>),
    },
    {
      key: 'coach',
      header: 'Coach',
      hideOnMobile: true,
      sortValue: (student) => (student.batch?.coach_id ? (coachNames[student.batch.coach_id] ?? '~').toLowerCase() : '~'),
      cell: (student) => {
        const name = student.batch?.coach_id ? coachNames[student.batch.coach_id] : undefined;
        return name ?? <span className="text-muted">-</span>;
      },
    },
    {
      key: 'status',
      header: 'Status',
      cell: (student) => (
        <Badge variant={memberStatusVariant(student.status)} size="sm">
          {MEMBER_STATUS_LABELS[student.status]}
        </Badge>
      ),
    },
    {
      key: 'last',
      header: t('members.lastVisit'),
      mono: true,
      hideOnMobile: true,
      sortValue: (student) => student.last_attendance_date ?? '',
      cell: (student) => (student.last_attendance_date ? formatDate(student.last_attendance_date) : t('members.never')),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('karate.title')}</h1>
          <p className="mt-2 max-w-2xl text-muted">Students, belts and money of the karate section in one place.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {canManage && (
            <Button
              type="button"
              variant="primary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<UserPlus className="size-4" aria-hidden="true" />}
              onClick={() => void openAdd()}
            >
              Add student
            </Button>
          )}
          <Button href="/karate/batches" variant="secondary" size="md" arrow={false} magnetic={false}>
            {t('nav.batches')}
          </Button>
          <Button href="/karate/belts" variant="secondary" size="md" arrow={false} magnetic={false} icon={<Medal className="size-4" aria-hidden="true" />}>
            {t('nav.belts')}
          </Button>
        </div>
      </header>

      {error && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-3xl border border-danger/40 bg-danger/15 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-semibold text-danger">{error}</p>
          <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={() => void load()}>
            {t('actions.retry')}
          </Button>
        </div>
      )}

      <section aria-label="Karate at a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          index={0}
          label="Active students"
          value={isLoading || error ? null : activeCount}
          icon={<Swords className="size-5" aria-hidden="true" />}
          highlight
          hint={isLoading || error ? undefined : `${students.length} on the register`}
          loading={isLoading}
        />
        <StatCard
          index={1}
          label="Not in a batch"
          value={isLoading || error ? null : withoutBatch}
          icon={<Users className="size-5" aria-hidden="true" />}
          hint="Active students without a class"
          href="/karate/batches"
          loading={isLoading}
        />
        <StatCard
          index={2}
          label={t('karate.beltsTitle')}
          value={isLoading || error ? null : (data?.upcomingExams ?? 0)}
          icon={<CalendarClock className="size-5" aria-hidden="true" />}
          hint="Upcoming belt exams"
          href="/karate/belts"
          loading={isLoading}
        />
        <StatCard
          index={3}
          label="Promotions"
          value={isLoading || error ? null : (data?.promotionsThisMonth ?? 0)}
          icon={<Medal className="size-5" aria-hidden="true" />}
          hint="Belts earned this month"
          loading={isLoading}
        />
      </section>

      <div className={isOwner ? 'grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]' : 'grid gap-6'}>
        <section aria-labelledby="belt-counts-title" className="flex min-w-0 flex-col gap-3 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
          <div>
            <h2 id="belt-counts-title" className="text-lg font-semibold tracking-display">
              Students per belt
            </h2>
            <p className="mt-1 text-sm text-muted">Active students only. Tap a belt to filter the list.</p>
          </div>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {BELTS.map((belt) => {
              const count = beltCounts.get(belt.key) ?? 0;
              const selected = beltFilter === belt.key;
              return (
                <li key={belt.key}>
                  <button suppressHydrationWarning
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setBeltFilter(selected ? null : belt.key)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-2xl border bg-tile p-3 text-left transition-colors duration-300 ease-out-expo',
                      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      selected ? 'border-accent' : 'border-transparent hover:border-border',
                    )}
                  >
                    <span aria-hidden="true" className="h-8 w-3 shrink-0 rounded-full border border-white/20" style={{ backgroundColor: belt.color }} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm text-muted">{belt.label}</span>
                      <span className="block font-mono text-2xl font-semibold leading-tight tabular">{isLoading ? '-' : count}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {isOwner && <KarateMoneyCard money={data?.money ?? null} loading={isLoading} error={Boolean(error)} onRetry={() => void load()} />}
      </div>

      <section aria-label="Students" className="flex flex-col gap-4">
        <div className="grid gap-4 rounded-3xl border border-border/40 bg-surface p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-4">
          <Input
            label={t('actions.search')}
            type="search"
            leftIcon={<Search />}
            value={search}
            placeholder="Name or roll number"
            onChange={(event) => setSearch(event.target.value)}
          />
          <Select
            label="Show"
            options={STATUS_OPTIONS}
            value={status}
            onChange={(event) => setStatus(event.target.value as StatusFilter)}
          />
          <Select label="Batch" options={batchOptions} value={batchFilter} onChange={(event) => setBatchFilter(event.target.value)} />
          <Select label="Gender" options={GENDER_OPTIONS} value={genderFilter} onChange={(event) => setGenderFilter(event.target.value)} />
          {isFiltered && (
            <div className="sm:col-span-2 xl:col-span-4">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                arrow={false}
                magnetic={false}
                onClick={() => {
                  setSearch('');
                  setStatus('active');
                  setBeltFilter(null);
                  setBatchFilter(ALL);
                  setGenderFilter(ALL);
                }}
              >
                {t('actions.reset')}
              </Button>
            </div>
          )}
        </div>

        <Table<Student>
          caption={t('karate.students')}
          columns={columns}
          rows={visible}
          getRowId={(student) => student.id}
          loading={isLoading}
          error={error}
          onRetry={() => void load()}
          filtered={isFiltered}
          pageSize={15}
          onRowClick={role === 'trainer' ? undefined : (student) => router.push(`/members/${student.id}`)}
          emptyTitle="No karate students yet"
          emptyHint="Add the first student with the button at the top. Their roll number (KRT-0001) is created automatically."
        />
      </section>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        variant="drawer"
        size="xl"
        label={t('karate.title')}
        title="Add karate student"
        description="The roll number is created automatically."
      >
        {formState === 'loading' || formState === 'idle' ? (
          <div role="status" aria-label={t('states.loading')} className="flex flex-col gap-4">
            <div className="skeleton h-40" />
            <div className="skeleton h-64" />
          </div>
        ) : formState === 'error' ? (
          <WidgetState
            tone="error"
            title={t('states.error')}
            text="Could not load the packages and batches."
            onRetry={() => {
              setFormState('idle');
              void openAdd();
            }}
          />
        ) : gymId ? (
          <MemberForm
            mode="create"
            gymId={gymId}
            packages={packages}
            batches={batches}
            defaultType="karate"
            onSuccess={(member: Member) => {
              toast.success(`${member.name} added as ${member.roll_no}`);
              setAddOpen(false);
              void load();
            }}
            onCancel={() => setAddOpen(false)}
          />
        ) : null}
      </Modal>
    </div>
  );
}
