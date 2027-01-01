'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, MessageCircle, Phone, Search, Send, ShieldAlert, Siren } from 'lucide-react';
import { toast } from 'sonner';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select, type SelectOption } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Table, type TableColumn } from '@/components/ui/Table';
import { DEFAULT_SETTINGS, MEMBER_TYPE_LABELS } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import {
  daysUntilInactive,
  getInactivityStage,
  inactiveDays,
  type InactivitySettings,
  type InactivityStage,
} from '@/lib/attendance';
import { createClient } from '@/lib/supabase/client';
import { buildTelLink, buildWhatsAppLink, cn, formatDate, normalizePkPhone, todayKarachi } from '@/lib/utils';
import type { Member, MemberType } from '@/types/member';

/* ------------------------------ Types ------------------------------ */

const MEMBER_COLUMNS =
  'id, gym_id, roll_no, type, name, phone, whatsapp, photo_url, join_date, expiry_date, status, last_attendance_date, auto_inactive_exempt';

type RiskMember = Pick<
  Member,
  | 'id'
  | 'gym_id'
  | 'roll_no'
  | 'type'
  | 'name'
  | 'phone'
  | 'whatsapp'
  | 'photo_url'
  | 'join_date'
  | 'expiry_date'
  | 'status'
  | 'last_attendance_date'
  | 'auto_inactive_exempt'
>;

/** "warning" = first reminder, "final_warning" = last reminder, "inactive" = goes inactive in tonight's run. */
type RiskStage = Exclude<InactivityStage, 'none'>;
type ReminderState = 'queued' | 'sent' | 'failed';
type ReminderType = 'inactive_warning' | 'inactive_final_warning';

interface RiskRow {
  member: RiskMember;
  absent: number;
  daysLeft: number;
  stage: RiskStage;
  /** Day the absence started counting: last visit, or the joining date for a member who never came. */
  anchor: string;
  reminder: ReminderState | null;
}

interface BulkItem {
  row: RiskRow;
  link: string | null;
  message: string;
}

type TypeTab = MemberType | 'all';
type StageFilter = RiskStage | 'all';

/* ------------------------------ Constants ------------------------------ */

const PAGE_SIZE = 20;
const QUERY_CHUNK = 500;
const MAX_MEMBERS = 2000;
const ID_CHUNK = 100;

const TABS: ReadonlyArray<{ key: TypeTab; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'gym', label: MEMBER_TYPE_LABELS.gym },
  { key: 'karate', label: MEMBER_TYPE_LABELS.karate },
];

const REMINDER_TYPES: readonly ReminderType[] = ['inactive_warning', 'inactive_final_warning'];

const STAGE_RANK: Record<RiskStage, number> = { warning: 1, final_warning: 2, inactive: 3 };

/* ------------------------------ Helpers ------------------------------ */

function chunk<T>(items: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let index = 0; index < items.length; index += size) parts.push(items.slice(index, index + size));
  return parts;
}

/** Moves a "YYYY-MM-DD" day by whole days (negative = earlier). */
function shiftDay(day: string, delta: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const moved = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + delta));
  return moved.toISOString().slice(0, 10);
}

function reminderType(stage: RiskStage): ReminderType {
  return stage === 'warning' ? 'inactive_warning' : 'inactive_final_warning';
}

/** One reminder per member per absence: the same key is used by the nightly job, so nobody is messaged twice. */
function dedupeKey(type: ReminderType, row: Pick<RiskRow, 'member' | 'anchor'>): string {
  return `${type}:${row.member.id}:${row.anchor}`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** WhatsApp reminder, English only. Every member gets their own name and number of days. */
function reminderMessage(row: RiskRow, gymName: string): string {
  const name = row.member.name;
  if (row.stage === 'warning') {
    return `Assalam o Alaikum ${name}, we have not seen you at ${gymName} for ${plural(row.absent, 'day')}. Please visit soon to keep your membership active. If there is no visit in the next ${plural(row.daysLeft, 'day')}, your membership will become inactive. Thank you.`;
  }
  if (row.stage === 'final_warning') {
    return `Assalam o Alaikum ${name}, final reminder: you have not visited ${gymName} for ${plural(row.absent, 'day')}. Only ${plural(row.daysLeft, 'day')} are left before your membership becomes inactive. Please contact us soon.`;
  }
  return `Assalam o Alaikum ${name}, you have not visited ${gymName} for ${plural(row.absent, 'day')} and your membership is about to become inactive. Please contact the reception today to keep it active.`;
}

function stageBadge(stage: RiskStage): { variant: BadgeVariant; label: string } {
  if (stage === 'warning') return { variant: 'expiring', label: 'Warning' };
  if (stage === 'final_warning') return { variant: 'partial', label: 'Final warning' };
  return { variant: 'inactive', label: 'Inactive tonight' };
}

function reminderBadge(state: ReminderState | null): { variant: BadgeVariant; label: string } | null {
  if (state === 'sent') return { variant: 'paid', label: 'Reminder sent' };
  if (state === 'queued') return { variant: 'info', label: 'Queued' };
  if (state === 'failed') return { variant: 'unpaid', label: 'Failed' };
  return null;
}

/* ------------------------------ Small components ------------------------------ */

function RowActions({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex items-center justify-end gap-1">
      {children}
    </div>
  );
}

function SummaryTile({ label, value, tone }: { label: string; value: number; tone: 'lime' | 'warning' | 'danger' }) {
  return (
    <div className="rounded-3xl border border-border/40 bg-surface p-4">
      <p className="text-[13px] text-muted">{label}</p>
      <p
        className={cn(
          'mt-1 font-mono text-4xl font-semibold tabular-nums',
          tone === 'lime' && 'text-accent',
          tone === 'warning' && 'text-warning',
          tone === 'danger' && 'text-danger',
        )}
      >
        {value}
      </p>
    </div>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function AtRiskMembersPage() {
  const { profile, role, gym, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const gymName = gym?.name ?? 'the gym';

  const [rows, setRows] = useState<RiskRow[]>([]);
  const [settings, setSettings] = useState<InactivitySettings>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState<TypeTab>('all');
  const [stageFilter, setStageFilter] = useState<StageFilter>('all');
  const [search, setSearch] = useState<string>('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const [bulk, setBulk] = useState<BulkItem[] | null>(null);
  const [bulkDone, setBulkDone] = useState<ReadonlySet<string>>(new Set());

  const requestRef = useRef<number>(0);

  const warningDays = settings.inactive_warning_days ?? DEFAULT_SETTINGS.inactive_warning_days;
  const finalWarningDays = settings.inactive_final_warning_days ?? DEFAULT_SETTINGS.inactive_final_warning_days;
  const afterDays = settings.inactive_after_days ?? DEFAULT_SETTINGS.inactive_after_days;
  const ruleEnabled = settings.auto_inactive_enabled ?? DEFAULT_SETTINGS.auto_inactive_enabled;

  const load = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    const supabase = createClient();

    try {
      // 1. The rule settings of this gym (defaults apply when the gym has no settings row).
      const { data: settingsRow, error: settingsError } = await supabase
        .from('settings')
        .select(
          'auto_inactive_enabled, inactive_after_days, inactive_warning_days, inactive_final_warning_days, apply_to_gym, apply_to_karate, exempt_paid_members',
        )
        .eq('gym_id', gymId)
        .maybeSingle();
      if (settingsError) throw new Error('settings');
      const resolved = (settingsRow ?? {}) as InactivitySettings;

      const enabled = resolved.auto_inactive_enabled ?? DEFAULT_SETTINGS.auto_inactive_enabled;
      const warning = resolved.inactive_warning_days ?? DEFAULT_SETTINGS.inactive_warning_days;
      const today = todayKarachi();

      if (!enabled) {
        if (requestId !== requestRef.current) return;
        setSettings(resolved);
        setRows([]);
        setError(null);
        setLoading(false);
        return;
      }

      // 2. Active members who have been away for at least the warning days.
      const cut = shiftDay(today, -warning);
      const members: RiskMember[] = [];
      for (let from = 0; from < MAX_MEMBERS; from += QUERY_CHUNK) {
        const { data, error: membersError } = await supabase
          .from('members')
          .select(MEMBER_COLUMNS)
          .eq('gym_id', gymId)
          .eq('status', 'active')
          .eq('auto_inactive_exempt', false)
          .or(`last_attendance_date.lte.${cut},and(last_attendance_date.is.null,join_date.lte.${cut})`)
          .order('roll_no', { ascending: true })
          .range(from, from + QUERY_CHUNK - 1);
        if (membersError) throw new Error('members');
        const part = (data ?? []) as unknown as RiskMember[];
        members.push(...part);
        if (part.length < QUERY_CHUNK) break;
      }

      const ids = members.map((member) => member.id);

      // 3. Latest payment date per member: a member who paid recently is in a grace period.
      const lastPaid = new Map<string, string>();
      for (const part of chunk(ids, ID_CHUNK)) {
        const { data, error: feesError } = await supabase
          .from('fees')
          .select('member_id, paid_date')
          .in('member_id', part)
          .in('status', ['paid', 'partial'])
          .not('paid_date', 'is', null);
        if (feesError) throw new Error('fees');
        for (const fee of (data ?? []) as Array<{ member_id: string; paid_date: string | null }>) {
          if (!fee.paid_date) continue;
          const known = lastPaid.get(fee.member_id);
          if (!known || fee.paid_date > known) lastPaid.set(fee.member_id, fee.paid_date);
        }
      }

      // 4. Keep the members the rule would warn (same logic as the nightly job).
      const built: RiskRow[] = [];
      for (const member of members) {
        const stage = getInactivityStage(member, resolved, { today, lastPaidDate: lastPaid.get(member.id) ?? null });
        if (stage === 'none') continue;
        built.push({
          member,
          absent: inactiveDays(member, today),
          daysLeft: daysUntilInactive(member, resolved, today),
          stage,
          anchor: member.last_attendance_date ?? member.join_date,
          reminder: null,
        });
      }

      // 5. Which of them already got this reminder (sent by staff or queued by the nightly job).
      const states = new Map<string, ReminderState>();
      for (const part of chunk(built.map((row) => row.member.id), ID_CHUNK)) {
        const { data, error: logError } = await supabase
          .from('notifications_log')
          .select('dedupe_key, status')
          .eq('gym_id', gymId)
          .in('member_id', part)
          .in('type', [...REMINDER_TYPES])
          .not('dedupe_key', 'is', null);
        if (logError) break; // The list is still useful without the reminder badges.
        for (const entry of (data ?? []) as Array<{ dedupe_key: string | null; status: ReminderState }>) {
          if (entry.dedupe_key) states.set(entry.dedupe_key, entry.status);
        }
      }
      for (const row of built) {
        row.reminder = states.get(dedupeKey(reminderType(row.stage), row)) ?? null;
      }

      if (requestId !== requestRef.current) return;
      setSettings(resolved);
      setRows(built);
      setSelected(new Set());
      setError(null);
      setLoading(false);
    } catch {
      if (requestId !== requestRef.current) return;
      setError('Could not load at-risk members. Check your connection and try again.');
      setLoading(false);
    }
  }, [gymId]);

  useEffect(() => {
    void load();
  }, [load]);

  /* ----- Filtering ----- */

  const filtered = useMemo<RiskRow[]>(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (tab !== 'all' && row.member.type !== tab) return false;
      if (stageFilter !== 'all' && row.stage !== stageFilter) return false;
      if (!term) return true;
      return (
        row.member.name.toLowerCase().includes(term) ||
        row.member.roll_no.toLowerCase().includes(term) ||
        row.member.phone.toLowerCase().includes(term)
      );
    });
  }, [rows, tab, stageFilter, search]);

  const counts = useMemo(
    () => ({
      warning: rows.filter((row) => row.stage === 'warning').length,
      final: rows.filter((row) => row.stage === 'final_warning').length,
      tonight: rows.filter((row) => row.stage === 'inactive').length,
    }),
    [rows],
  );

  const stageOptions = useMemo<SelectOption[]>(
    () => [
      { value: 'all', label: 'All stages' },
      { value: 'warning', label: `Warning (day ${warningDays}+)` },
      { value: 'final_warning', label: `Final warning (day ${finalWarningDays}+)` },
      { value: 'inactive', label: `Inactive tonight (day ${afterDays}+)` },
    ],
    [warningDays, finalWarningDays, afterDays],
  );

  const isFiltered = tab !== 'all' || stageFilter !== 'all' || search.trim().length > 0;

  /* ----- Selection ----- */

  const visibleSelected = useMemo(() => filtered.filter((row) => selected.has(row.member.id)), [filtered, selected]);

  const toggleOne = useCallback((id: string): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectAllVisible = (): void => {
    setSelected((current) => {
      const next = new Set(current);
      filtered.forEach((row) => next.add(row.member.id));
      return next;
    });
  };

  /* ----- Reminders ----- */

  const markReminder = useCallback((memberId: string, state: ReminderState): void => {
    setRows((current) => current.map((row) => (row.member.id === memberId ? { ...row, reminder: state } : row)));
  }, []);

  /** Saves a reminder that staff opened in WhatsApp. A reminder the nightly job already queued is marked as sent. */
  const logReminder = useCallback(
    async (row: RiskRow, message: string): Promise<void> => {
      if (!gymId) return;
      const supabase = createClient();
      const type = reminderType(row.stage);
      const key = dedupeKey(type, row);
      const sentBy = profile?.id ?? null;

      const { error: insertError } = await supabase.from('notifications_log').insert({
        gym_id: gymId,
        member_id: row.member.id,
        type,
        channel: 'whatsapp',
        phone: normalizePkPhone(row.member.whatsapp ?? row.member.phone),
        message,
        status: 'sent',
        dedupe_key: key,
        created_by: sentBy,
      });

      if (insertError?.code === '23505') {
        const { error: updateError } = await supabase
          .from('notifications_log')
          .update({ status: 'sent', sent_at: new Date().toISOString(), error: null, created_by: sentBy })
          .eq('gym_id', gymId)
          .eq('dedupe_key', key);
        if (updateError) {
          toast.error('WhatsApp opened, but the reminder could not be saved to the log.');
          return;
        }
      } else if (insertError) {
        toast.error('WhatsApp opened, but the reminder could not be saved to the log.');
        return;
      }
      markReminder(row.member.id, 'sent');
    },
    [gymId, profile?.id, markReminder],
  );

  const buildItem = useCallback(
    (row: RiskRow): BulkItem => {
      const message = reminderMessage(row, gymName);
      return { row, message, link: buildWhatsAppLink(row.member.whatsapp ?? row.member.phone, message) };
    },
    [gymName],
  );

  const openBulk = (): void => {
    const ordered = [...visibleSelected].sort((a, b) => STAGE_RANK[b.stage] - STAGE_RANK[a.stage] || b.absent - a.absent);
    setBulk(ordered.map(buildItem));
    setBulkDone(new Set());
  };

  const closeBulk = (): void => {
    setBulk(null);
    setBulkDone(new Set());
  };

  const finishItem = (item: BulkItem): void => {
    setBulkDone((current) => new Set(current).add(item.row.member.id));
    void logReminder(item.row, item.message);
  };

  /** Browsers allow one new tab per click, so "Send next" opens the next member's chat each time it is pressed. */
  const sendNext = (): void => {
    if (!bulk) return;
    const next = bulk.find((item) => item.link !== null && !bulkDone.has(item.row.member.id));
    if (!next || !next.link) return;
    window.open(next.link, '_blank', 'noopener,noreferrer');
    finishItem(next);
  };

  const bulkSendable = bulk ? bulk.filter((item) => item.link !== null) : [];
  const bulkRemaining = bulkSendable.filter((item) => !bulkDone.has(item.row.member.id)).length;

  /* ----- Table ----- */

  const columns = useMemo<TableColumn<RiskRow>[]>(
    () => [
      {
        key: 'select',
        header: 'Select',
        mobileLabel: 'Select',
        className: 'w-16',
        cell: (row) => (
          <input suppressHydrationWarning
            type="checkbox"
            checked={selected.has(row.member.id)}
            onChange={() => toggleOne(row.member.id)}
            aria-label={`Select ${row.member.name}`}
            className="size-5 cursor-pointer rounded accent-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
        ),
      },
      {
        key: 'member',
        header: 'Member',
        primary: true,
        sortValue: (row) => row.member.name.toLowerCase(),
        className: 'min-w-[14rem]',
        cell: (row) => (
          <div className="flex min-w-0 items-center gap-3">
            <MemberAvatar name={row.member.name} photoUrl={row.member.photo_url} />
            <div className="min-w-0">
              <p className="truncate font-semibold">{row.member.name}</p>
              <p className="font-mono text-[13px] tabular-nums text-accent">{row.member.roll_no}</p>
            </div>
          </div>
        ),
      },
      {
        key: 'type',
        header: 'Type',
        cell: (row) => <Badge variant="outline">{MEMBER_TYPE_LABELS[row.member.type]}</Badge>,
      },
      {
        key: 'last_visit',
        header: t('members.lastVisit'),
        mono: true,
        sortValue: (row) => row.member.last_attendance_date ?? '',
        cell: (row) => (row.member.last_attendance_date ? formatDate(row.member.last_attendance_date) : t('members.never')),
      },
      {
        key: 'absent',
        header: 'Days absent',
        mono: true,
        sortValue: (row) => row.absent,
        cell: (row) => plural(row.absent, 'day'),
      },
      {
        key: 'days_left',
        header: 'Days left',
        mono: true,
        sortValue: (row) => row.daysLeft,
        cell: (row) => (
          <span className={cn(row.daysLeft <= 3 ? 'font-semibold text-danger' : row.daysLeft <= 7 ? 'text-warning' : '')}>
            {row.daysLeft === 0 ? 'Tonight' : plural(row.daysLeft, 'day')}
          </span>
        ),
      },
      {
        key: 'stage',
        header: 'Stage',
        sortValue: (row) => STAGE_RANK[row.stage],
        cell: (row) => {
          const stage = stageBadge(row.stage);
          const reminder = reminderBadge(row.reminder);
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant={stage.variant} size="sm" dot>
                {stage.label}
              </Badge>
              {reminder && (
                <Badge variant={reminder.variant} size="sm">
                  {reminder.label}
                </Badge>
              )}
            </div>
          );
        },
      },
      {
        key: 'actions',
        header: 'Quick actions',
        align: 'end',
        mobileLabel: 'Actions',
        cell: (row) => {
          const tel = buildTelLink(row.member.phone);
          const item = buildItem(row);
          return (
            <RowActions label={`Quick actions for ${row.member.name}`}>
              {tel && (
                <Button href={tel} variant="ghost" size="sm" iconOnly icon={<Phone className="size-4" />} aria-label={`${t('actions.call')} ${row.member.name}`} magnetic={false} />
              )}
              {item.link && (
                <Button
                  href={item.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="ghost"
                  size="sm"
                  iconOnly
                  icon={<MessageCircle className="size-4" />}
                  aria-label={`${t('actions.sendReminder')} (${t('actions.whatsapp')}): ${row.member.name}`}
                  magnetic={false}
                  onClick={() => void logReminder(row, item.message)}
                />
              )}
            </RowActions>
          );
        },
      },
    ],
    [selected, toggleOne, buildItem, logReminder],
  );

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
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('members.atRiskTitle')}</h1>
          <p className="mt-2 max-w-2xl text-muted">{t('members.atRiskHint', { days: warningDays })}</p>
          <p className="mt-1 text-sm text-muted" aria-live="polite">
            {loading && rows.length === 0
              ? t('states.loading')
              : `${filtered.length} ${filtered.length === 1 ? 'member' : 'members'}${isFiltered ? ' match your filters' : ' at risk'}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button href="/members/inactive" variant="secondary" size="md" arrow={false} magnetic={false}>
            {t('nav.inactive')}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            arrow={false}
            magnetic={false}
            disabled={visibleSelected.length === 0}
            icon={<Send className="size-4" aria-hidden="true" />}
            onClick={openBulk}
          >
            {visibleSelected.length > 0 ? `Send reminders (${visibleSelected.length})` : 'Send reminders'}
          </Button>
        </div>
      </header>

      {!ruleEnabled && !loading && (
        <div role="status" className="flex items-start gap-3 rounded-3xl border border-warning/30 bg-warning/10 p-4 text-sm">
          <Siren className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
          <p>The auto-inactive rule is switched off in Settings, so no member is marked at risk.</p>
        </div>
      )}

      <section aria-label="Summary" className="grid gap-3 sm:grid-cols-3">
        <SummaryTile label={`Warning (day ${warningDays}+)`} value={counts.warning} tone="warning" />
        <SummaryTile label={`Final warning (day ${finalWarningDays}+)`} value={counts.final} tone="warning" />
        <SummaryTile label={`Inactive in tonight's run (day ${afterDays}+)`} value={counts.tonight} tone="danger" />
      </section>

      <section aria-label="Filters" className="flex flex-col gap-4 rounded-3xl border border-border/40 bg-surface p-4 sm:p-5">
        <div role="tablist" aria-label="Member type" className="grid w-full max-w-md grid-cols-3 gap-1.5 rounded-full bg-tile p-1.5">
          {TABS.map((item) => {
            const active = tab === item.key;
            return (
              <button suppressHydrationWarning
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.key)}
                className={cn(
                  'h-10 rounded-full text-sm font-semibold transition-colors duration-300 ease-out-expo',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  active ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text',
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
          <Input
            label={t('actions.search')}
            type="search"
            leftIcon={<Search />}
            value={search}
            placeholder={t('members.searchPlaceholder')}
            onChange={(event) => setSearch(event.target.value)}
          />
          <Select
            label="Stage"
            options={stageOptions}
            value={stageFilter}
            onChange={(event) => setStageFilter(event.target.value as StageFilter)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} disabled={filtered.length === 0} onClick={selectAllVisible}>
            {`Select all (${filtered.length})`}
          </Button>
          <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} disabled={selected.size === 0} onClick={() => setSelected(new Set())}>
            Clear selection
          </Button>
          {isFiltered && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              arrow={false}
              magnetic={false}
              onClick={() => {
                setTab('all');
                setStageFilter('all');
                setSearch('');
              }}
            >
              {t('actions.reset')}
            </Button>
          )}
        </div>
      </section>

      <Table<RiskRow>
        caption={t('members.atRiskTitle')}
        columns={columns}
        rows={filtered}
        getRowId={(row) => row.member.id}
        loading={loading || authLoading}
        error={error}
        onRetry={() => void load()}
        filtered={isFiltered}
        emptyTitle="Nobody is at risk"
        emptyHint={`Members who stay away for ${warningDays} days or more will be listed here, before they become inactive.`}
        pageSize={PAGE_SIZE}
        defaultSort={{ key: 'absent', direction: 'desc' }}
      />

      <Modal
        open={bulk !== null}
        onClose={closeBulk}
        title="Send WhatsApp reminders"
        label="At-risk members"
        description="WhatsApp opens one chat at a time with the message ready. Press send in WhatsApp, then come back and press Send next."
        size="lg"
        footer={
          <>
            <Button variant="secondary" fullWidth className="sm:w-auto" onClick={closeBulk}>
              {t('actions.close')}
            </Button>
            <Button
              variant="primary"
              arrow={false}
              fullWidth
              className="sm:w-auto"
              disabled={bulkRemaining === 0}
              icon={<Send className="size-4" aria-hidden="true" />}
              onClick={sendNext}
            >
              {bulkRemaining === 0 ? 'All done' : `Send next (${bulkRemaining} left)`}
            </Button>
          </>
        }
      >
        {bulk && (
          <div className="flex flex-col gap-4">
            {bulk[0] && (
              <div className="rounded-3xl border border-border/40 bg-tile p-4">
                <p className="text-[13px] font-semibold text-muted">Message preview ({bulk[0].row.member.name})</p>
                <p className="mt-2 whitespace-pre-wrap text-sm">
                  {bulk[0].message}
                </p>
                <p className="mt-3 text-[13px] text-muted">Each member gets their own name and number of days.</p>
              </div>
            )}

            <ul className="flex flex-col gap-2" aria-label="Members to remind">
              {bulk.map((item) => {
                const done = bulkDone.has(item.row.member.id);
                return (
                  <li key={item.row.member.id} className="flex items-center justify-between gap-3 rounded-3xl border border-border/40 bg-surface p-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <MemberAvatar name={item.row.member.name} photoUrl={item.row.member.photo_url} className="size-10" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{item.row.member.name}</p>
                        <p className="text-[13px] text-muted">
                          <span className="font-mono tabular-nums text-accent">{item.row.member.roll_no}</span> · {plural(item.row.absent, 'day')} absent
                        </p>
                      </div>
                    </div>
                    {item.link === null ? (
                      <Badge variant="unpaid" size="sm">
                        No valid number
                      </Badge>
                    ) : done ? (
                      <Badge variant="paid" size="sm" dot>
                        <Check className="size-3" aria-hidden="true" /> Opened
                      </Badge>
                    ) : (
                      <Button
                        href={item.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        variant="secondary"
                        size="sm"
                        arrow={false}
                        magnetic={false}
                        icon={<MessageCircle className="size-4" aria-hidden="true" />}
                        aria-label={`${t('actions.whatsapp')}: ${item.row.member.name}`}
                        onClick={() => finishItem(item)}
                      >
                        {t('actions.whatsapp')}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Modal>
    </div>
  );
}
