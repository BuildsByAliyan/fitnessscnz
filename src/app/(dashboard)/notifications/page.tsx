'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, ExternalLink, Eye, MessageCircle, Search, Send, ShieldAlert, Users } from 'lucide-react';
import { toast } from 'sonner';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea, type SelectOption } from '@/components/ui/Input';
import { ConfirmModal } from '@/components/ui/Modal';
import { Table, type TableColumn } from '@/components/ui/Table';
import { GYM_HOURS_TEXT } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { buildWhatsAppLink, cn, formatDateTime } from '@/lib/utils';
import {
  NOTIFICATION_TYPE_LABELS,
  type BulkTemplate,
  type NotificationAudience,
  type NotificationLogItem,
  type NotificationLogPage,
  type NotificationPreview,
  type NotificationSendResult,
  type NotificationStatus,
  type NotificationType,
  type SendItem,
  type SendItemStatus,
} from '@/lib/whatsapp';
import type { MemberType } from '@/types/member';

/*
 * Notifications screen (owner and admin).
 *   1. Compose: choose who gets the message (audience), which template and, for an announcement, the text (English).
 *   2. Preview: the exact audience and the exact text of every message. Nothing is sent yet.
 *   3. Send: API mode sends automatically. Link mode prepares the messages and gives one "Open WhatsApp" button per member.
 *   4. History: every message ever sent or queued, with its status and a filter.
 */

/* ------------------------------ Constants ------------------------------ */

const HISTORY_PAGE_SIZE = 15;
const SEARCH_DEBOUNCE_MS = 300;
const MAX_ROLL_NUMBERS = 100;

type SectionFilter = 'all' | MemberType;
type StatusFilter = 'all' | NotificationStatus;

interface FormState {
  audience: NotificationAudience;
  template: BulkTemplate;
  section: SectionFilter;
  expiringDays: string;
  rolls: string;
  text: string;
}

const INITIAL_FORM: FormState = {
  audience: 'all',
  template: 'announcement',
  section: 'all',
  expiringDays: '7',
  rolls: '',
  text: '',
};

const AUDIENCE_OPTIONS: readonly SelectOption[] = [
  { value: 'all', label: 'All active members' },
  { value: 'fees_due', label: 'Fees due' },
  { value: 'expiring', label: 'Membership expiring soon' },
  { value: 'at_risk', label: 'At-risk (20+ days absent)' },
  { value: 'birthday', label: 'Birthdays today' },
  { value: 'members', label: 'Specific members (roll numbers)' },
];

const SECTION_OPTIONS: readonly SelectOption[] = [
  { value: 'all', label: 'Gym and Karate' },
  { value: 'gym', label: 'Gym only' },
  { value: 'karate', label: 'Karate only' },
];

/** Ready-made announcement texts. Staff pick one, check it and send. {name}, {roll} and {gym} are filled in for every member. */
const ANNOUNCEMENT_PRESETS: ReadonlyArray<{ key: string; label: string; text: string }> = [
  {
    key: 'timings',
    label: 'Gym timings',
    text: `Our gym timings are ${GYM_HOURS_TEXT}. The gym is closed on Sundays. See you at {gym}!`,
  },
  {
    key: 'holiday',
    label: 'Holiday notice',
    text: 'The gym will be closed on [date] for [reason]. We will reopen on [date]. Sorry for the inconvenience.',
  },
  {
    key: 'absence',
    label: 'We miss you (7 days)',
    text: 'We have not seen you at {gym} for a week. Is everything okay? Come back and keep your routine going. We are waiting for you!',
  },
];

/** A preset or typed text that still has [brackets] to fill in must not be sent as it is. */
const UNFILLED_BRACKETS = /\[[^\]]*\]/;

const TEMPLATE_LABELS: Record<BulkTemplate, string> = {
  announcement: 'Announcement (write your own)',
  fee_due: 'Fees due reminder',
  expiry_reminder: 'Membership expiry reminder',
  inactive_warning: 'Absence warning (20-day / final)',
  birthday: 'Birthday wish',
  welcome: 'Welcome message',
};

const ANNOUNCEMENT: BulkTemplate = 'announcement';

/** Templates that make sense for each audience. The first one is the default. */
const TEMPLATES_FOR: Record<NotificationAudience, readonly BulkTemplate[]> = {
  all: ['announcement'],
  fees_due: ['fee_due', 'announcement'],
  expiring: ['expiry_reminder', 'announcement'],
  at_risk: ['inactive_warning', 'announcement'],
  birthday: ['birthday', 'announcement'],
  members: ['announcement', 'welcome', 'fee_due', 'expiry_reminder', 'inactive_warning', 'birthday'],
};

const TEMPLATE_HINTS: Record<BulkTemplate, string> = {
  announcement: 'Your text is sent as written. {name}, {roll} and {gym} are filled in for every member.',
  fee_due: 'Each member gets their own pending amount and months. Members with no pending fees are skipped.',
  expiry_reminder: 'Each member gets their own expiry date. Members without an expiry date are skipped.',
  inactive_warning: 'The 20-day warning, or the final warning from day 27. The same reminders are never sent twice.',
  birthday: 'A short birthday wish with the gym name.',
  welcome: 'Roll number and expiry date of the member.',
};

const STATUS_TABS: ReadonlyArray<{ key: StatusFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'queued', label: 'Queued' },
  { key: 'sent', label: 'Sent' },
  { key: 'failed', label: 'Failed' },
];

const TYPE_FILTER_OPTIONS: readonly SelectOption[] = [
  { value: 'all', label: 'All types' },
  ...(Object.keys(NOTIFICATION_TYPE_LABELS) as NotificationType[]).map((type) => ({
    value: type,
    label: NOTIFICATION_TYPE_LABELS[type],
  })),
];

/* ------------------------------ Helpers ------------------------------ */

type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

async function requestJson<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const response = await fetch(url, init);
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const message =
        typeof payload === 'object' && payload !== null && 'error' in payload && typeof (payload as { error: unknown }).error === 'string'
          ? (payload as { error: string }).error
          : response.status === 401
            ? 'Your session expired. Please log in again.'
            : 'Something went wrong. Please try again.';
      return { ok: false, error: message };
    }
    return { ok: true, data: payload as T };
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your internet connection.' };
  }
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState<T>(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

function splitRollNumbers(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

function statusBadge(status: SendItemStatus): { variant: BadgeVariant; label: string } {
  switch (status) {
    case 'sent':
      return { variant: 'paid', label: 'Sent' };
    case 'queued':
      return { variant: 'partial', label: 'Queued' };
    case 'failed':
      return { variant: 'unpaid', label: 'Failed' };
    case 'duplicate':
      return { variant: 'info', label: 'Already messaged' };
  }
}

function typeLabel(type: string): string {
  return type in NOTIFICATION_TYPE_LABELS ? NOTIFICATION_TYPE_LABELS[type as NotificationType] : type;
}

/* ------------------------------ Small pieces ------------------------------ */

function Tile({ label, value, tone }: { label: string; value: number; tone?: 'warning' | 'danger' }) {
  return (
    <div className="rounded-2xl bg-tile p-4">
      <p className="text-[13px] text-muted">{label}</p>
      <p
        className={cn(
          'mt-1 font-mono text-3xl font-semibold tabular-nums',
          tone === 'warning' && value > 0 && 'text-warning',
          tone === 'danger' && value > 0 && 'text-danger',
        )}
      >
        {value}
      </p>
    </div>
  );
}

function MessageBubble({ text }: { text: string }) {
  return (
    <div
      className="whitespace-pre-wrap break-words rounded-2xl rounded-ss-md border border-border/40 bg-tile p-4 text-[15px] leading-relaxed"
    >
      {text}
    </div>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function NotificationsPage() {
  const { role, loading: authLoading } = useAuth();
  const isTrainer = !authLoading && role === 'trainer';

  /* Compose */
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'text' | 'rolls' | 'expiringDays', string>>>({});
  const [preview, setPreview] = useState<NotificationPreview | null>(null);
  const [previewing, setPreviewing] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState<boolean>(false);
  const [sending, setSending] = useState<boolean>(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [result, setResult] = useState<NotificationSendResult | null>(null);
  /** Kept until a send has finished, so pressing Send twice can never message a member twice. */
  const campaignRef = useRef<string | null>(null);

  /* History */
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [search, setSearch] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [history, setHistory] = useState<NotificationLogPage | null>(null);
  const [historyLoading, setHistoryLoading] = useState<boolean>(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historyRequest = useRef<number>(0);
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS);

  const templateOptions: SelectOption[] = TEMPLATES_FOR[form.audience].map((value) => ({ value, label: TEMPLATE_LABELS[value] }));

  /* ------------------------------ History ------------------------------ */

  const loadHistory = useCallback(async (): Promise<void> => {
    const requestId = ++historyRequest.current;
    setHistoryLoading(true);

    const params = new URLSearchParams({ page: String(page), page_size: String(HISTORY_PAGE_SIZE) });
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (typeFilter !== 'all') params.set('type', typeFilter);
    if (debouncedSearch.trim() !== '') params.set('q', debouncedSearch.trim());

    const outcome = await requestJson<NotificationLogPage>(`/api/notifications?${params.toString()}`);
    if (requestId !== historyRequest.current) return;

    if (!outcome.ok) {
      setHistoryError(outcome.error);
    } else {
      setHistory(outcome.data);
      setHistoryError(null);
    }
    setHistoryLoading(false);
  }, [page, statusFilter, typeFilter, debouncedSearch]);

  useEffect(() => {
    if (authLoading || isTrainer) return;
    void loadHistory();
  }, [authLoading, isTrainer, loadHistory]);

  // A new search starts on page 1.
  const previousSearch = useRef<string>(debouncedSearch);
  useEffect(() => {
    if (previousSearch.current !== debouncedSearch) {
      previousSearch.current = debouncedSearch;
      setPage(1);
    }
  }, [debouncedSearch]);

  /* ------------------------------ Compose ------------------------------ */

  /** Any change to the form makes the old preview invalid. */
  const patchForm = (patch: Partial<FormState>): void => {
    // A changed message is a new campaign. Reusing the old id would mark members as "already messaged" with the old text.
    campaignRef.current = null;
    setForm((current) => ({ ...current, ...patch }));
    setPreview(null);
    setPreviewError(null);
    setSendError(null);
    setFieldErrors({});
  };

  const changeAudience = (audience: NotificationAudience): void => {
    const allowed = TEMPLATES_FOR[audience];
    patchForm({ audience, template: allowed.includes(form.template) ? form.template : (allowed[0] ?? ANNOUNCEMENT) });
  };

  const validate = (): boolean => {
    const errors: Partial<Record<'text' | 'rolls' | 'expiringDays', string>> = {};
    if (form.template === ANNOUNCEMENT) {
      if (form.text.trim().length < 3) errors.text = 'Write the announcement text.';
      else if (UNFILLED_BRACKETS.test(form.text)) errors.text = 'Replace the [bracketed] parts with real details before sending.';
    }
    if (form.audience === 'members') {
      const rolls = splitRollNumbers(form.rolls);
      if (rolls.length === 0) errors.rolls = 'Enter at least one roll number.';
      else if (rolls.length > MAX_ROLL_NUMBERS) errors.rolls = `Use at most ${MAX_ROLL_NUMBERS} roll numbers at a time.`;
    }
    if (form.audience === 'expiring') {
      const days = Number(form.expiringDays);
      if (!Number.isInteger(days) || days < 1 || days > 60) errors.expiringDays = 'Enter a number from 1 to 60.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const buildBody = (action: 'preview' | 'send'): Record<string, unknown> => ({
    action,
    audience: form.audience,
    template: form.template,
    member_type: form.section,
    expiring_days: form.audience === 'expiring' ? Number(form.expiringDays) : undefined,
    roll_numbers: form.audience === 'members' ? splitRollNumbers(form.rolls) : undefined,
    text: form.template === ANNOUNCEMENT ? form.text.trim() : undefined,
    campaign_id: action === 'send' ? campaignRef.current ?? undefined : undefined,
  });

  const runPreview = async (): Promise<void> => {
    if (!validate()) return;
    setPreviewing(true);
    setPreviewError(null);
    setResult(null);
    const outcome = await requestJson<NotificationPreview>('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildBody('preview')),
    });
    setPreviewing(false);

    if (!outcome.ok) {
      setPreview(null);
      setPreviewError(outcome.error);
      return;
    }
    setPreview(outcome.data);
  };

  const runSend = async (): Promise<void> => {
    if (!preview) return;
    if (!campaignRef.current) campaignRef.current = crypto.randomUUID();

    setSending(true);
    setSendError(null);
    const outcome = await requestJson<NotificationSendResult>('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildBody('send')),
    });
    setSending(false);
    setConfirmOpen(false);

    if (!outcome.ok) {
      setSendError(outcome.error);
      toast.error(outcome.error);
      return;
    }

    campaignRef.current = null;
    setResult(outcome.data);
    setPreview(null);

    const { counts, mode } = outcome.data;
    if (mode === 'api') {
      toast.success(`${counts.sent} sent${counts.failed > 0 ? `, ${counts.failed} failed` : ''}.`);
    } else {
      toast.success(`${counts.queued} messages are ready. Open WhatsApp for each member.`);
    }
    setPage(1);
    void loadHistory();
  };

  /* ------------------------------ Link mode: open and mark as sent ------------------------------ */

  const markSent = useCallback(
    async (ids: readonly string[]): Promise<void> => {
      if (ids.length === 0) return;
      const outcome = await requestJson<{ ok: true; updated: number }>('/api/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      if (!outcome.ok) {
        toast.error('WhatsApp opened, but the message could not be marked as sent.');
        return;
      }

      const done = new Set(ids);
      setResult((current) =>
        current
          ? {
              ...current,
              counts: {
                ...current.counts,
                queued: current.items.filter((item) => item.status === 'queued' && !(item.log_id && done.has(item.log_id))).length,
                sent: current.items.filter((item) => item.status === 'sent' || (item.status === 'queued' && item.log_id && done.has(item.log_id))).length,
              },
              items: current.items.map((item) =>
                item.status === 'queued' && item.log_id && done.has(item.log_id) ? { ...item, status: 'sent' as const } : item,
              ),
            }
          : current,
      );
      void loadHistory();
    },
    [loadHistory],
  );

  const openNext = (): void => {
    const next = result?.items.find((item) => item.status === 'queued' && item.link);
    if (!next?.link) return;
    window.open(next.link, '_blank', 'noopener,noreferrer');
    if (next.log_id) void markSent([next.log_id]);
  };

  /* ------------------------------ History table ------------------------------ */

  const columns: TableColumn<NotificationLogItem>[] = [
    {
      key: 'when',
      header: 'When',
      mono: true,
      className: 'min-w-[11rem]',
      cell: (row) => formatDateTime(row.sent_at),
    },
    {
      key: 'member',
      header: 'Member',
      primary: true,
      className: 'min-w-[14rem]',
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-3">
          <MemberAvatar name={row.member_name ?? '?'} photoUrl={row.photo_url} />
          <div className="min-w-0">
            <p className="truncate font-semibold">{row.member_name ?? 'Unknown member'}</p>
            <p className="font-mono text-[13px] tabular-nums text-accent">{row.roll_no ?? row.phone ?? '-'}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      cell: (row) => <Badge variant="outline">{typeLabel(row.type)}</Badge>,
    },
    {
      key: 'message',
      header: 'Message',
      className: 'min-w-[16rem] max-w-[28rem]',
      cell: (row) => (
        <p title={row.message} className="line-clamp-2 whitespace-pre-line text-sm text-muted">
          {row.message}
        </p>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) => {
        const badge = statusBadge(row.status);
        return (
          <div className="flex flex-col items-start gap-1">
            <Badge variant={badge.variant} size="sm" dot>
              {badge.label}
            </Badge>
            {row.status === 'failed' && row.error ? <span className="max-w-[16rem] text-xs text-danger">{row.error}</span> : null}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Action',
      align: 'end',
      cell: (row) => {
        const link = row.status === 'queued' ? buildWhatsAppLink(row.phone, row.message) : null;
        if (!link) return <span className="text-muted">-</span>;
        return (
          <div className="flex justify-end" onClick={(event) => event.stopPropagation()}>
            <Button
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              variant="primary"
              size="sm"
              arrow={false}
              magnetic={false}
              icon={<MessageCircle className="size-4" aria-hidden="true" />}
              aria-label={`Open WhatsApp for ${row.member_name ?? row.phone ?? 'this member'}`}
              onClick={() => void markSent([row.id])}
            >
              Open
            </Button>
          </div>
        );
      },
    },
  ];

  const counts = history?.counts ?? { sent: 0, queued: 0, failed: 0 };
  const tabCount = (key: StatusFilter): number | null => {
    if (!history) return null;
    return key === 'all' ? counts.sent + counts.queued + counts.failed : counts[key];
  };
  const filtered = statusFilter !== 'all' || typeFilter !== 'all' || search.trim() !== '';
  const mode = history?.meta.mode ?? result?.mode ?? preview?.mode ?? null;
  const queuedLeft = result?.items.filter((item) => item.status === 'queued' && item.link).length ?? 0;

  /* ------------------------------ No access ------------------------------ */

  if (isTrainer) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
        <ShieldAlert className="size-8 text-accent" aria-hidden="true" />
        <h1 className="text-xl font-semibold tracking-display">Notifications are sent by the owner and reception</h1>
        <Button href="/attendance" variant="secondary" size="md" arrow={false} magnetic={false}>
          {t('nav.attendance')}
        </Button>
      </div>
    );
  }

  /* ------------------------------ Render ------------------------------ */

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('notifications.title')}</h1>
          <p className="mt-2 max-w-2xl text-muted">
            Send reminders and announcements on WhatsApp. Check the preview first, then send.
          </p>
        </div>
        {mode ? (
          <Badge variant={mode === 'api' ? 'active' : 'info'} dot>
            {mode === 'api' ? 'Automatic sending (WhatsApp API)' : 'Link mode (you open each chat)'}
          </Badge>
        ) : null}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        {/* ------------------------------ Compose ------------------------------ */}
        <section aria-labelledby="compose-title" className="h-fit rounded-container border border-border/40 bg-surface p-5 sm:p-6">
          <h2 id="compose-title" className="flex items-center gap-2 text-lg font-semibold tracking-display">
            <Send className="size-5 text-accent" aria-hidden="true" />
            New message
          </h2>

          <form
            noValidate
            className="mt-5 flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void runPreview();
            }}
          >
            <Select
              label="Who gets it"
              options={AUDIENCE_OPTIONS}
              value={form.audience}
              onChange={(event) => changeAudience(event.target.value as NotificationAudience)}
            />

            {form.audience !== 'members' ? (
              <Select
                label="Section"
                options={SECTION_OPTIONS}
                value={form.section}
                onChange={(event) => patchForm({ section: event.target.value as SectionFilter })}
              />
            ) : null}

            {form.audience === 'expiring' ? (
              <Input
                label="Expiring within (days)"
                type="number"
                inputMode="numeric"
                min={1}
                max={60}
                value={form.expiringDays}
                onChange={(event) => patchForm({ expiringDays: event.target.value })}
                error={fieldErrors.expiringDays}
              />
            ) : null}

            {form.audience === 'members' ? (
              <Textarea
                label="Roll numbers"
                rows={3}
                className="font-mono"
                value={form.rolls}
                onChange={(event) => patchForm({ rolls: event.target.value })}
                error={fieldErrors.rolls}
                hint="Separate with commas or new lines, for example GYM-0007, KRT-0003."
              />
            ) : null}

            <Select
              label="Template"
              options={templateOptions}
              value={form.template}
              onChange={(event) => patchForm({ template: event.target.value as BulkTemplate })}
              hint={TEMPLATE_HINTS[form.template]}
            />

            {form.template === ANNOUNCEMENT ? (
              <div className="flex flex-col gap-3">
                <div role="group" aria-label="Ready-made texts" className="flex flex-wrap gap-2">
                  {ANNOUNCEMENT_PRESETS.map((preset) => (
                    <button suppressHydrationWarning
                      key={preset.key}
                      type="button"
                      onClick={() => patchForm({ text: preset.text })}
                      className={cn(
                        'inline-flex h-9 items-center rounded-full bg-tile px-4 text-sm font-semibold text-muted transition-colors duration-300 ease-out-expo hover:text-text',
                        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      )}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <Textarea
                  label="Announcement text"
                  rows={5}
                  maxLength={1000}
                  value={form.text}
                  onChange={(event) => patchForm({ text: event.target.value })}
                  error={fieldErrors.text}
                  hint={`${form.text.length}/1000. Use {name}, {roll} and {gym} to personalise it.`}
                />
              </div>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              arrow={false}
              magnetic={false}
              loading={previewing}
              icon={<Eye className="size-5" aria-hidden="true" />}
              fullWidth
            >
              Preview messages
            </Button>
          </form>
        </section>

        {/* ------------------------------ Preview / result ------------------------------ */}
        <section aria-live="polite" aria-label="Preview and result" className="min-w-0">
          {previewing ? (
            <div role="status" aria-label={t('states.loading')} className="flex flex-col gap-3 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
              <span className="skeleton h-6 w-1/3 rounded-full" />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[0, 1, 2, 3].map((index) => (
                  <span key={index} className="skeleton h-20 rounded-2xl" />
                ))}
              </div>
              <span className="skeleton h-32 rounded-2xl" />
              <span className="skeleton h-14 rounded-2xl" />
              <span className="skeleton h-14 rounded-2xl" />
            </div>
          ) : previewError ? (
            <div role="alert" className="flex flex-col items-center gap-3 rounded-container border border-danger/40 bg-surface px-6 py-12 text-center">
              <AlertTriangle className="size-8 text-danger" aria-hidden="true" />
              <p className="font-semibold">{t('states.error')}</p>
              <p className="max-w-md text-sm text-muted">{previewError}</p>
              <Button variant="secondary" size="md" arrow={false} magnetic={false} onClick={() => void runPreview()}>
                {t('actions.retry')}
              </Button>
            </div>
          ) : preview ? (
            <div className="flex flex-col gap-5 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
              <h2 className="text-lg font-semibold tracking-display">Preview</h2>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Tile label="Members" value={preview.total_matching} />
                <Tile label="With a number" value={preview.with_number} />
                <Tile label="No number" value={preview.without_number} tone="warning" />
                <Tile label="Skipped" value={preview.skipped_count} />
              </div>

              {preview.over_limit ? (
                <p role="alert" className="flex items-start gap-2 rounded-2xl bg-danger/15 p-4 text-sm text-danger">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  This audience is larger than {preview.limit} members, so it cannot be sent in one go. Narrow it down, for example Gym only or Karate only.
                </p>
              ) : null}

              {preview.unmatched.length > 0 ? (
                <p role="status" className="flex items-start gap-2 rounded-2xl bg-warning/15 p-4 text-sm text-warning">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    No member found for: <span className="font-mono">{preview.unmatched.join(', ')}</span>
                  </span>
                </p>
              ) : null}

              {preview.skipped.length > 0 ? (
                <details className="rounded-2xl bg-tile p-4 text-sm">
                  <summary className="cursor-pointer font-medium">
                    {preview.skipped_count} skipped (not a fit for this template)
                  </summary>
                  <ul className="mt-3 flex max-h-40 flex-col gap-1 overflow-y-auto text-muted">
                    {preview.skipped.map((item) => (
                      <li key={item.roll_no} className="flex flex-wrap justify-between gap-2">
                        <span>
                          <span className="font-mono text-accent">{item.roll_no}</span> {item.name}
                        </span>
                        <span>{item.reason}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}

              {preview.recipients.length === 0 ? (
                <div role="status" className="flex flex-col items-center gap-3 rounded-2xl bg-tile px-4 py-10 text-center">
                  <Users className="size-8 text-muted" aria-hidden="true" />
                  <p className="font-semibold">No members match this audience</p>
                  <p className="max-w-sm text-sm text-muted">Try another audience, section or template.</p>
                </div>
              ) : (
                <>
                  <div>
                    <p className="mb-2 text-sm font-medium text-muted">Sample message</p>
                    <MessageBubble text={(preview.recipients.find((item) => item.phone) ?? preview.recipients[0])?.message ?? ''} />
                  </div>

                  <div>
                    <p className="mb-2 text-sm font-medium text-muted">Everyone who will get a message</p>
                    <ul className="flex max-h-[26rem] flex-col gap-2 overflow-y-auto pe-1">
                      {preview.recipients.map((recipient) => (
                        <li key={recipient.member_id} className="rounded-2xl bg-tile p-3">
                          <div className="flex items-center gap-3">
                            <MemberAvatar name={recipient.name} photoUrl={recipient.photo_url} />
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-semibold">{recipient.name}</p>
                              <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
                                <span className="font-mono tabular-nums text-accent">{recipient.roll_no}</span>
                                <span className="font-mono tabular-nums">{recipient.phone ?? ''}</span>
                              </p>
                            </div>
                            {recipient.phone ? (
                              <Badge variant="outline" size="sm">
                                {typeLabel(recipient.notification_type)}
                              </Badge>
                            ) : (
                              <Badge variant="unpaid" size="sm">
                                No number
                              </Badge>
                            )}
                          </div>
                          <details className="mt-2">
                            <summary className="cursor-pointer text-sm text-accent">Show message</summary>
                            <div className="mt-2">
                              <MessageBubble text={recipient.message} />
                            </div>
                          </details>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {sendError ? (
                    <p role="alert" className="rounded-2xl bg-danger/15 p-4 text-sm text-danger">
                      {sendError}
                    </p>
                  ) : null}

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-sm text-muted">
                      {preview.mode === 'api'
                        ? 'Messages are sent right away through the WhatsApp API.'
                        : 'Messages are prepared first. You open WhatsApp for each member in the next step.'}
                    </p>
                    <Button
                      variant="primary"
                      size="lg"
                      arrow={false}
                      magnetic={false}
                      disabled={preview.over_limit || preview.recipients.length === 0}
                      icon={<Send className="size-5" aria-hidden="true" />}
                      onClick={() => {
                        setSendError(null);
                        setConfirmOpen(true);
                      }}
                    >
                      {preview.mode === 'api' ? `Send to ${preview.total_matching}` : `Prepare ${preview.total_matching} messages`}
                    </Button>
                  </div>
                </>
              )}
            </div>
          ) : result ? (
            <div className="flex flex-col gap-5 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold tracking-display">{result.mode === 'api' ? 'Sent' : 'Ready to open'}</h2>
                {result.mode === 'link' && queuedLeft > 0 ? (
                  <Button
                    variant="primary"
                    size="md"
                    arrow={false}
                    magnetic={false}
                    icon={<ExternalLink className="size-4" aria-hidden="true" />}
                    onClick={openNext}
                  >
                    Open next ({queuedLeft} left)
                  </Button>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Tile label={result.mode === 'api' ? 'Sent' : 'Marked sent'} value={result.counts.sent} />
                <Tile label="Waiting for you" value={result.counts.queued} />
                <Tile label="Failed" value={result.counts.failed} tone="danger" />
                <Tile label="Already messaged" value={result.counts.duplicate} />
              </div>

              {result.mode === 'link' ? (
                <p className="text-sm text-muted">
                  Tap <span className="font-semibold text-text">Open WhatsApp</span> for each member and press send in WhatsApp. The message is marked as sent when you open it.
                </p>
              ) : null}

              <ul className="flex max-h-[28rem] flex-col gap-2 overflow-y-auto pe-1">
                {result.items.map((item: SendItem) => {
                  const badge = statusBadge(item.status);
                  return (
                    <li key={item.member_id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-tile p-3">
                      <MemberAvatar name={item.name} photoUrl={item.photo_url} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold">{item.name}</p>
                        <p className="text-[13px] text-muted">
                          <span className="font-mono tabular-nums text-accent">{item.roll_no}</span>
                          {item.error ? <span className="ms-2 text-danger">{item.error}</span> : null}
                        </p>
                      </div>
                      <Badge variant={badge.variant} size="sm" dot>
                        {badge.label}
                      </Badge>
                      {item.status === 'queued' && item.link ? (
                        <Button
                          href={item.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          variant="primary"
                          size="sm"
                          arrow={false}
                          magnetic={false}
                          icon={<MessageCircle className="size-4" aria-hidden="true" />}
                          aria-label={`Open WhatsApp for ${item.name}`}
                          onClick={() => {
                            if (item.log_id) void markSent([item.log_id]);
                          }}
                        >
                          Open WhatsApp
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              <Button
                variant="secondary"
                size="md"
                arrow={false}
                magnetic={false}
                onClick={() => {
                  setResult(null);
                  setForm(INITIAL_FORM);
                }}
              >
                Write another message
              </Button>
            </div>
          ) : (
            <div className="flex h-full min-h-[18rem] flex-col items-center justify-center gap-3 rounded-container border border-dashed border-border/50 bg-surface px-6 py-12 text-center">
              <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-accent/15 text-accent">
                <Bell className="size-7" />
              </span>
              <p className="text-lg font-semibold">Choose who to message</p>
              <p className="max-w-sm text-sm text-muted">
                Pick an audience and a template, then press Preview. You will see every member and the exact text before anything is sent.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* ------------------------------ History ------------------------------ */}
      <section aria-labelledby="history-title" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="history-title" className="text-xl font-semibold tracking-display">
            History
          </h2>
          <p className="text-sm text-muted" aria-live="polite">
            {history ? `${history.total} ${history.total === 1 ? 'message' : 'messages'}${filtered ? ' match your filters' : ''}` : t('states.loading')}
          </p>
        </div>

        <div className="flex flex-col gap-4 rounded-3xl border border-border/40 bg-surface p-4 sm:p-5">
          <div role="tablist" aria-label="Message status" className="grid w-full max-w-xl grid-cols-4 gap-1.5 rounded-full bg-tile p-1.5">
            {STATUS_TABS.map((tab) => {
              const selected = statusFilter === tab.key;
              const count = tabCount(tab.key);
              return (
                <button suppressHydrationWarning
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setStatusFilter(tab.key);
                    setPage(1);
                  }}
                  className={cn(
                    'flex h-10 items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition-colors duration-300 ease-out-expo',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                    selected ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text',
                  )}
                >
                  {tab.label}
                  {count !== null ? <span className="font-mono text-xs tabular-nums opacity-80">{count}</span> : null}
                </button>
              );
            })}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Search message or number"
              leftIcon={<Search aria-hidden="true" />}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              autoComplete="off"
              maxLength={60}
            />
            <Select
              label="Type"
              options={TYPE_FILTER_OPTIONS}
              value={typeFilter}
              onChange={(event) => {
                setTypeFilter(event.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        <Table
          caption="Notification history"
          columns={columns}
          rows={history?.items ?? []}
          getRowId={(row) => row.id}
          loading={historyLoading && !history}
          error={historyError && !history ? historyError : null}
          onRetry={() => void loadHistory()}
          filtered={filtered}
          emptyTitle={filtered ? undefined : t('notifications.none')}
          emptyHint={filtered ? undefined : 'Messages you send or prepare will be listed here.'}
          pagination={{
            page,
            pageSize: HISTORY_PAGE_SIZE,
            total: history?.total ?? 0,
            onPageChange: setPage,
          }}
        />
      </section>

      <ConfirmModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => runSend()}
        loading={sending}
        title={preview?.mode === 'api' ? 'Send these messages?' : 'Prepare these messages?'}
        description={
          preview
            ? preview.mode === 'api'
              ? `${preview.total_matching} members will get a WhatsApp message now. This cannot be undone.`
              : `${preview.total_matching} messages will be saved to the history. You open WhatsApp for each member next.`
            : undefined
        }
        confirmLabel={preview?.mode === 'api' ? 'Send now' : 'Prepare'}
      />
    </div>
  );
}
