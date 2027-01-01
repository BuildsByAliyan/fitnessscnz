'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { CalendarClock, CalendarPlus, Check, ClipboardCheck, Medal, Trash2, TrendingUp, X } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { MemberAvatar } from '@/components/dashboard/PendingFeesList';
import { StatCard, WidgetState } from '@/components/dashboard/StatCard';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea, type SelectOption } from '@/components/ui/Input';
import { ConfirmModal, Modal } from '@/components/ui/Modal';
import { BELT_EXAM_FEES, BELT_KEYS, BELTS, PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/lib/supabase/client';
import { cn, daysBetween, formatDate, formatPKR, todayKarachi } from '@/lib/utils';
import type { BeltKey } from '@/types/member';

/*
 * Belt exams: schedule an exam, record the result (a pass promotes the student), see upcoming and overdue exams
 * and the belt history of everyone. Owners and admins record results; trainers can schedule exams for their own
 * students (the database rules decide who may do what). Karate has boys and girls, so nothing here is gender specific.
 */

type ExamResult = 'pass' | 'fail' | 'pending';

const EXAM_LIMIT = 1000;
const HISTORY_STEP = 20;

const EXAM_SELECT =
  'id, member_id, from_belt, to_belt, date, result, note, created_at, fee_amount, fee_paid, fee_paid_date, fee_method, member:members(id, roll_no, name, photo_url, belt)';

interface ExamMember {
  id: string;
  roll_no: string;
  name: string;
  photo_url: string | null;
  belt: BeltKey | null;
}

interface Exam {
  id: string;
  member_id: string;
  from_belt: BeltKey;
  to_belt: BeltKey;
  date: string;
  result: ExamResult;
  note: string | null;
  created_at: string;
  /** Exam fee in PKR (set when the exam is scheduled), and how much of it is received. */
  fee_amount: number;
  fee_paid: number;
  fee_paid_date: string | null;
  fee_method: string | null;
  member: ExamMember;
}

const feeBalance = (exam: Pick<Exam, 'fee_amount' | 'fee_paid'>): number => Math.max(0, exam.fee_amount - exam.fee_paid);
const defaultFee = (belt: string): string => String(BELT_EXAM_FEES[belt as BeltKey] ?? 0);

interface Student extends ExamMember {
  status: string;
}

interface PageData {
  exams: Exam[];
  students: Student[];
}

const EXAM_VARIANT = { pass: 'active', fail: 'unpaid', pending: 'expiring' } as const;
const EXAM_LABEL: Record<ExamResult, string> = { pass: 'Passed', fail: 'Failed', pending: 'Pending' };

/** Result badge of the belt history: an icon plus a word, so the result never depends on colour alone. */
function ResultBadge({ result }: { result: ExamResult }) {
  const Icon = result === 'pass' ? Check : result === 'fail' ? X : CalendarClock;
  return (
    <Badge variant={EXAM_VARIANT[result]} size="sm">
      <Icon className="mr-1 size-3.5" aria-hidden="true" />
      {EXAM_LABEL[result]}
    </Badge>
  );
}

/* ------------------------------ Helpers ------------------------------ */

const beltIndex = (belt: BeltKey | null): number => BELT_KEYS.findIndex((key) => key === belt);

function BeltChip({ belt }: { belt: BeltKey | null }) {
  const info = BELTS.find((item) => item.key === belt);
  if (!info) return <span className="text-muted">-</span>;
  return (
    <span
      className="inline-flex items-center rounded-full border border-white/10 px-3 py-1 text-[13px] font-semibold"
      style={{ backgroundColor: info.color, color: info.ink }}
    >
      {info.label}
    </span>
  );
}

function BeltMove({ from, to }: { from: BeltKey; to: BeltKey }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <BeltChip belt={from} />
      <span aria-hidden="true" className="text-muted">
        &rarr;
      </span>
      <BeltChip belt={to} />
    </span>
  );
}

function relativeDay(date: string, today: string): string {
  const diff = daysBetween(today, date);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return diff > 0 ? `In ${diff} days` : `${Math.abs(diff)} days ago`;
}

function nextBelt(belt: BeltKey | null): BeltKey | null {
  const index = beltIndex(belt ?? 'white');
  return BELT_KEYS[index + 1] ?? null;
}

/* ------------------------------ Data ------------------------------ */

async function fetchPage(gymId: string): Promise<PageData> {
  const supabase = createClient();
  const [examResult, studentResult] = await Promise.all([
    supabase.from('belt_exams').select(EXAM_SELECT).eq('gym_id', gymId).order('date', { ascending: false }).order('created_at', { ascending: false }).limit(EXAM_LIMIT),
    supabase
      .from('members')
      .select('id, roll_no, name, photo_url, belt, status')
      .eq('gym_id', gymId)
      .eq('type', 'karate')
      .eq('status', 'active')
      .order('name', { ascending: true })
      .limit(1000),
  ]);

  if (examResult.error || studentResult.error) throw new Error('load');

  const rows = (examResult.data ?? []) as unknown as Array<Omit<Exam, 'member'> & { member: ExamMember | ExamMember[] | null }>;
  const exams: Exam[] = [];
  for (const row of rows) {
    const member = Array.isArray(row.member) ? row.member[0] : row.member;
    if (member) exams.push({ ...row, member });
  }

  return { exams, students: (studentResult.data ?? []) as unknown as Student[] };
}

/* ------------------------------ Schedule dialog ------------------------------ */

const scheduleSchema = z.object({
  member_id: z.guid('Choose a student'),
  to_belt: z.enum(BELT_KEYS, 'Choose the belt'),
  date: z.iso.date('Choose the exam date'),
  note: z.string().trim().max(300, 'The note is too long'),
});

type ScheduleField = 'member_id' | 'to_belt' | 'date' | 'note' | 'fee' | 'form';

interface ScheduleDialogProps {
  gymId: string;
  profileId: string;
  students: readonly Student[];
  pendingMemberIds: ReadonlySet<string>;
  presetMemberId?: string;
  onClose: () => void;
  onSaved: () => void;
}

function ScheduleDialog({ gymId, profileId, students, pendingMemberIds, presetMemberId, onClose, onSaved }: ScheduleDialogProps) {
  const today = todayKarachi();

  const [memberId, setMemberId] = useState<string>(presetMemberId ?? '');
  const [toBelt, setToBelt] = useState<string>(() => {
    const preset = students.find((student) => student.id === presetMemberId);
    return preset ? (nextBelt(preset.belt) ?? '') : '';
  });
  const [fee, setFee] = useState<string>(() => {
    const preset = students.find((student) => student.id === presetMemberId);
    const first = preset ? nextBelt(preset.belt) : null;
    return first ? defaultFee(first) : '0';
  });
  const [date, setDate] = useState<string>(today);
  const [note, setNote] = useState<string>('');
  const [errors, setErrors] = useState<Partial<Record<ScheduleField, string>>>({});
  const [saving, setSaving] = useState<boolean>(false);

  const student = students.find((item) => item.id === memberId) ?? null;
  const fromBelt: BeltKey = student?.belt ?? 'white';

  const studentOptions = useMemo<SelectOption[]>(
    () => students.map((item) => ({ value: item.id, label: `${item.name} (${item.roll_no})` })),
    [students],
  );

  const beltOptions = useMemo<SelectOption[]>(
    () => BELTS.filter((belt) => beltIndex(belt.key) > beltIndex(fromBelt)).map((belt) => ({ value: belt.key, label: `${belt.label} belt` })),
    [fromBelt],
  );

  function chooseStudent(id: string): void {
    setMemberId(id);
    const picked = students.find((item) => item.id === id);
    const first = picked ? nextBelt(picked.belt) : null;
    setToBelt(first ?? '');
    setFee(first ? defaultFee(first) : '0');
    setErrors({});
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;

    const parsed = scheduleSchema.safeParse({ member_id: memberId, to_belt: toBelt, date, note });
    if (!parsed.success) {
      const next: Partial<Record<ScheduleField, string>> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === 'member_id' || field === 'to_belt' || field === 'date' || field === 'note') next[field] ??= issue.message;
        else next.form ??= issue.message;
      }
      setErrors(next);
      return;
    }

    const values = parsed.data;
    if (beltIndex(values.to_belt) <= beltIndex(fromBelt)) {
      setErrors({ to_belt: 'Choose a belt higher than the current one' });
      return;
    }
    if (pendingMemberIds.has(values.member_id)) {
      setErrors({ member_id: 'This student already has an exam waiting for a result' });
      return;
    }

    const feeAmount = Number(fee);
    if (!Number.isInteger(feeAmount) || feeAmount < 0 || feeAmount > 1000000) {
      setErrors({ fee: 'Enter the fee as a whole number, 0 or more' });
      return;
    }

    setErrors({});
    setSaving(true);

    const { error } = await createClient()
      .from('belt_exams')
      .insert({
        fee_amount: feeAmount,
        gym_id: gymId,
        member_id: values.member_id,
        from_belt: fromBelt,
        to_belt: values.to_belt,
        date: values.date,
        result: 'pending',
        examiner_id: profileId,
        note: values.note === '' ? null : values.note,
      })
      .select('id')
      .single();

    if (error) {
      setSaving(false);
      setErrors({
        form:
          error.code === '42501'
            ? 'You are not allowed to schedule an exam for this student.'
            : 'Could not schedule the exam. Check your connection and try again.',
      });
      return;
    }

    toast.success('Exam scheduled');
    onSaved();
    onClose();
  }

  const FORM_ID = 'schedule-exam-form';

  return (
    <Modal
      open
      onClose={saving ? () => undefined : onClose}
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      label={t('karate.beltsTitle')}
      title="Schedule belt exam"
      size="md"
      footer={
        <div className="flex w-full flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} onClick={onClose} disabled={saving}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" size="md" arrow={false} magnetic={false} loading={saving}>
            Schedule exam
          </Button>
        </div>
      }
    >
      <form id={FORM_ID} onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4" noValidate>
        <Select
          label="Student"
          required
          options={studentOptions}
          placeholderOption="Choose a student"
          value={memberId}
          onChange={(event) => chooseStudent(event.target.value)}
          error={errors.member_id}
        />

        {student && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-tile p-3">
            <MemberAvatar name={student.name} photoUrl={student.photo_url} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{student.name}</p>
              <p className="text-[13px] text-muted">{student.belt ? 'Current belt' : 'No belt set yet, treated as White'}</p>
            </div>
            <BeltChip belt={fromBelt} />
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Exam for belt"
            required
            options={beltOptions}
            placeholderOption={student && beltOptions.length === 0 ? 'Already the highest belt' : 'Choose the belt'}
            value={toBelt}
            disabled={!student || beltOptions.length === 0}
            onChange={(event) => {
              setToBelt(event.target.value);
              setFee(defaultFee(event.target.value));
            }}
            error={errors.to_belt}
          />
          <Input label="Exam date" type="date" required min={today} value={date} onChange={(event) => setDate(event.target.value)} error={errors.date} />
        </div>

        <Input
          label="Exam fee (PKR)"
          type="number"
          inputMode="numeric"
          min={0}
          max={1000000}
          value={fee}
          onChange={(event) => setFee(event.target.value)}
          error={errors.fee}
          hint={toBelt ? `Normal fee for the ${BELTS.find((belt) => belt.key === toBelt)?.label ?? ''} belt: ${formatPKR(BELT_EXAM_FEES[toBelt as BeltKey] ?? 0)}. You can change it for this exam.` : undefined}
        />

        <Textarea label="Note (optional)" rows={2} maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} error={errors.note} />

        {errors.form && (
          <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/15 px-4 py-3 text-sm font-semibold text-danger">
            {errors.form}
          </p>
        )}
      </form>
    </Modal>
  );
}

/* ------------------------------ Result dialog ------------------------------ */

interface ResultDialogProps {
  exam: Exam;
  gymId: string;
  profileId: string;
  onClose: () => void;
  onSaved: () => void;
}

function ResultDialog({ exam, gymId, profileId, onClose, onSaved }: ResultDialogProps) {
  const [result, setResult] = useState<'pass' | 'fail' | null>(null);
  const [note, setNote] = useState<string>(exam.note ?? '');
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  async function save(): Promise<void> {
    if (saving) return;
    if (!result) {
      setError('Choose Pass or Fail first.');
      return;
    }
    setSaving(true);
    setError(null);

    const supabase = createClient();
    const trimmed = note.trim().slice(0, 300);

    // 1. Save the result. Only a still-pending exam can be changed, so a double click cannot promote twice.
    const { error: examError } = await supabase
      .from('belt_exams')
      .update({ result, note: trimmed === '' ? null : trimmed, examiner_id: profileId })
      .eq('id', exam.id)
      .eq('gym_id', gymId)
      .eq('result', 'pending')
      .select('id')
      .single();

    if (examError) {
      setSaving(false);
      setError(
        examError.code === 'PGRST116'
          ? 'This exam already has a result, or you are not allowed to record it.'
          : 'Could not save the result. Check your connection and try again.',
      );
      return;
    }

    // 2. A pass moves the student to the new belt (never backwards).
    let promoted = false;
    if (result === 'pass') {
      const { data: current, error: readError } = await supabase.from('members').select('belt').eq('id', exam.member_id).eq('gym_id', gymId).single();
      const currentBelt = (current as { belt: BeltKey | null } | null)?.belt ?? null;

      if (readError) {
        await supabase.from('belt_exams').update({ result: 'pending', note: exam.note }).eq('id', exam.id).eq('gym_id', gymId);
        setSaving(false);
        setError('Could not read the student, so nothing was saved. Please try again.');
        return;
      }

      if (beltIndex(exam.to_belt) > beltIndex(currentBelt)) {
        const { error: beltError } = await supabase
          .from('members')
          .update({ belt: exam.to_belt })
          .eq('id', exam.member_id)
          .eq('gym_id', gymId)
          .select('id')
          .single();

        if (beltError) {
          // The result and the belt must never disagree: undo the result.
          await supabase.from('belt_exams').update({ result: 'pending', note: exam.note }).eq('id', exam.id).eq('gym_id', gymId);
          setSaving(false);
          setError('The belt could not be changed, so the result was not saved. Please try again.');
          return;
        }
        promoted = true;
      }
    }

    if (result === 'pass' && promoted) {
      toast.success(`${exam.member.name} is now a ${BELTS.find((belt) => belt.key === exam.to_belt)?.label ?? ''} belt`);
    } else if (result === 'pass') {
      toast.success('Result saved. The student already wears this belt or a higher one, so the belt stayed the same.');
    } else {
      toast.success('Result saved');
    }
    onSaved();
    onClose();
  }

  return (
    <Modal
      open
      onClose={saving ? () => undefined : onClose}
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      label={t('karate.beltsTitle')}
      title={exam.member.name}
      description={`${exam.member.roll_no} · exam on ${formatDate(exam.date, 'long')}`}
      size="md"
      footer={
        <div className="flex w-full flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} onClick={onClose} disabled={saving}>
            {t('actions.cancel')}
          </Button>
          <Button type="button" variant="primary" size="md" arrow={false} magnetic={false} loading={saving} disabled={!result} onClick={() => void save()}>
            {result === 'pass' ? 'Save and promote' : 'Save result'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="rounded-2xl bg-tile p-4">
          <p className="mb-2 text-sm text-muted">Belt exam</p>
          <BeltMove from={exam.from_belt} to={exam.to_belt} />
        </div>

        <div role="radiogroup" aria-label="Exam result" className="grid grid-cols-2 gap-3">
          {(['pass', 'fail'] as const).map((value) => {
            const selected = result === value;
            const Icon = value === 'pass' ? Check : X;
            return (
              <button suppressHydrationWarning
                key={value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  setResult(value);
                  setError(null);
                }}
                className={cn(
                  'flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-lg font-semibold transition-colors duration-300 ease-out-expo',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  selected
                    ? value === 'pass'
                      ? 'border-accent bg-accent text-accent-ink'
                      : 'border-danger bg-danger/15 text-danger'
                    : 'border-border/40 bg-tile text-muted hover:text-text',
                )}
              >
                <Icon className="size-5" aria-hidden="true" />
                {value === 'pass' ? 'Passed' : 'Failed'}
              </button>
            );
          })}
        </div>

        {result === 'pass' && (
          <p className="rounded-2xl bg-tile p-3 text-sm text-muted">
            Saving will move the student to the {BELTS.find((belt) => belt.key === exam.to_belt)?.label} belt and add it to the belt history.
          </p>
        )}

        <Textarea label="Note (optional)" rows={2} maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} />

        {error && (
          <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/15 px-4 py-3 text-sm font-semibold text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/* ------------------------------ Exam fee dialog ------------------------------ */

interface FeeDialogProps {
  exam: Exam;
  gymId: string;
  onClose: () => void;
  onSaved: () => void;
}

function FeeDialog({ exam, gymId, onClose, onSaved }: FeeDialogProps) {
  const balance = feeBalance(exam);
  const [amount, setAmount] = useState<string>(String(balance));
  const [method, setMethod] = useState<string>('cash');
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const methodOptions = useMemo<SelectOption[]>(
    () => PAYMENT_METHODS.map((key) => ({ value: key, label: PAYMENT_METHOD_LABELS[key] })),
    [],
  );

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;
    const value = Number(amount);
    if (!Number.isInteger(value) || value < 1 || value > balance) {
      setError(`Enter an amount between 1 and ${formatPKR(balance)}.`);
      return;
    }
    setError(null);
    setSaving(true);
    // One atomic step on the server (see supabase/migrations/005): safe even if two people click at the same time.
    const { error: updateError } = await createClient().rpc('receive_belt_exam_fee', {
      p_exam_id: exam.id,
      p_amount: value,
      p_method: method,
    });
    if (updateError) {
      setSaving(false);
      setError(
        updateError.code === '42501'
          ? 'You are not allowed to receive fees.'
          : updateError.code === '23514'
            ? 'This is more than the balance. Someone may have received it already. Reload the page.'
            : 'Could not save the fee. Check your connection and try again.',
      );
      return;
    }
    toast.success(`${formatPKR(value)} received from ${exam.member.name}`);
    onSaved();
    onClose();
  }

  const FORM_ID = 'exam-fee-form';

  return (
    <Modal
      open
      onClose={saving ? () => undefined : onClose}
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      label="Receive exam fee"
      title="Receive exam fee"
      size="md"
      footer={
        <div className="flex w-full flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} onClick={onClose} disabled={saving}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" size="md" arrow={false} magnetic={false} loading={saving}>
            Receive fee
          </Button>
        </div>
      }
    >
      <form id={FORM_ID} onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4" noValidate>
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-tile p-3">
          <MemberAvatar name={exam.member.name} photoUrl={exam.member.photo_url} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{exam.member.name}</p>
            <p className="text-[13px] text-muted">
              Fee {formatPKR(exam.fee_amount)} · received {formatPKR(exam.fee_paid)} · balance {formatPKR(balance)}
            </p>
          </div>
          <BeltMove from={exam.from_belt} to={exam.to_belt} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Amount (PKR)" type="number" inputMode="numeric" min={1} max={balance} required value={amount} onChange={(event) => setAmount(event.target.value)} />
          <Select label="Paid by" options={methodOptions} value={method} onChange={(event) => setMethod(event.target.value)} />
        </div>
        {error && (
          <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/15 px-4 py-3 text-sm font-semibold text-danger">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

/* ------------------------------ Exam rows ------------------------------ */

interface ExamRowProps {
  exam: Exam;
  today: string;
  overdue?: boolean;
  canRecord: boolean;
  linkProfile: boolean;
  onRecord: () => void;
  onCancel: () => void;
  onFee: () => void;
}

/** "Exam fee Rs 2,000" with a Paid / Unpaid / balance badge. Nothing when the exam has no fee. */
function FeeLine({ exam }: { exam: Exam }) {
  if (exam.fee_amount <= 0) return null;
  const balance = feeBalance(exam);
  return (
    <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-muted sm:justify-end">
      <span>Exam fee {formatPKR(exam.fee_amount)}</span>
      <Badge variant={balance === 0 ? 'active' : 'unpaid'} size="sm">
        {balance === 0 ? 'Paid' : balance === exam.fee_amount ? 'Unpaid' : `${formatPKR(balance)} due`}
      </Badge>
    </p>
  );
}

function ExamRow({ exam, today, overdue = false, canRecord, linkProfile, onRecord, onCancel, onFee }: ExamRowProps) {
  return (
    <li className={cn('flex flex-col gap-3 rounded-2xl bg-tile p-4 sm:flex-row sm:items-center', overdue && 'border border-warning/40')}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <MemberAvatar name={exam.member.name} photoUrl={exam.member.photo_url} />
        <div className="min-w-0">
          {linkProfile ? (
            <Link href={`/members/${exam.member.id}`} className="block truncate rounded-md font-semibold transition-colors duration-300 ease-out-expo hover:text-accent">
              {exam.member.name}
            </Link>
          ) : (
            <p className="truncate font-semibold">{exam.member.name}</p>
          )}
          <p className="font-mono text-[13px] tabular-nums text-accent">{exam.member.roll_no}</p>
        </div>
      </div>

      <BeltMove from={exam.from_belt} to={exam.to_belt} />

      <div className="sm:w-40 sm:text-right">
        <p className="font-mono text-[13px] tabular-nums text-muted">{formatDate(exam.date)}</p>
        <Badge variant={overdue ? 'unpaid' : 'info'} size="sm">
          {overdue ? `Result needed · ${relativeDay(exam.date, today)}` : relativeDay(exam.date, today)}
        </Badge>
        <FeeLine exam={exam} />
      </div>

      {canRecord && (
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {feeBalance(exam) > 0 && (
            <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={onFee}>
              Receive fee
            </Button>
          )}
          <Button type="button" variant="primary" size="sm" arrow={false} magnetic={false} icon={<ClipboardCheck className="size-4" aria-hidden="true" />} onClick={onRecord}>
            Record result
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            iconOnly
            icon={<Trash2 className="size-4" aria-hidden="true" />}
            aria-label={`Cancel the exam of ${exam.member.name}`}
            magnetic={false}
            onClick={onCancel}
          />
        </div>
      )}
    </li>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-container border border-border/40 bg-surface p-5 sm:p-6">
      <div>
        <h2 className="text-xl font-semibold tracking-display">{title}</h2>
        {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/* ------------------------------ Page ------------------------------ */

type DialogState =
  | { kind: 'none' }
  | { kind: 'schedule' }
  | { kind: 'result'; exam: Exam }
  | { kind: 'cancel'; exam: Exam }
  | { kind: 'fee'; exam: Exam };

export default function KarateBeltsPage() {
  const { profile, role, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const canRecord = role === 'owner' || role === 'admin';

  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });
  const [cancelling, setCancelling] = useState<boolean>(false);
  const [memberFilter, setMemberFilter] = useState<string>('all');
  const [shown, setShown] = useState<number>(HISTORY_STEP);

  const requestRef = useRef<number>(0);
  const today = todayKarachi();

  const load = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    try {
      const next = await fetchPage(gymId);
      if (requestId !== requestRef.current) return;
      setData(next);
      setError(null);
    } catch {
      if (requestId !== requestRef.current) return;
      setError('Could not load the belt exams. Check your connection and try again.');
    }
    setLoading(false);
  }, [gymId]);

  useEffect(() => {
    void load();
  }, [load]);

  const exams = useMemo<Exam[]>(() => data?.exams ?? [], [data]);

  const upcoming = useMemo(
    () => exams.filter((exam) => exam.result === 'pending' && exam.date >= today).sort((a, b) => a.date.localeCompare(b.date)),
    [exams, today],
  );
  const overdue = useMemo(
    () => exams.filter((exam) => exam.result === 'pending' && exam.date < today).sort((a, b) => a.date.localeCompare(b.date)),
    [exams, today],
  );
  const history = useMemo(() => exams.filter((exam) => exam.result !== 'pending'), [exams]);

  const pendingMemberIds = useMemo(() => new Set(exams.filter((exam) => exam.result === 'pending').map((exam) => exam.member_id)), [exams]);

  const monthPrefix = today.slice(0, 7);
  const promotions = useMemo(() => history.filter((exam) => exam.result === 'pass' && exam.date.startsWith(monthPrefix)).length, [history, monthPrefix]);
  const passRate = useMemo(() => {
    if (history.length === 0) return null;
    return Math.round((history.filter((exam) => exam.result === 'pass').length / history.length) * 100);
  }, [history]);

  const memberOptions = useMemo<SelectOption[]>(() => {
    const byId = new Map<string, string>();
    for (const exam of history) byId.set(exam.member_id, exam.member.name);
    const sorted = [...byId.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    return [{ value: 'all', label: 'All students' }, ...sorted.map(([value, label]) => ({ value, label }))];
  }, [history]);

  const timeline = useMemo(
    () => (memberFilter === 'all' ? history : history.filter((exam) => exam.member_id === memberFilter)),
    [history, memberFilter],
  );

  async function cancelExam(exam: Exam): Promise<void> {
    if (!gymId || cancelling) return;
    setCancelling(true);
    const { error: deleteError } = await createClient()
      .from('belt_exams')
      .delete()
      .eq('id', exam.id)
      .eq('gym_id', gymId)
      .eq('result', 'pending')
      .select('id')
      .single();
    setCancelling(false);

    if (deleteError) {
      toast.error(deleteError.code === 'PGRST116' ? 'This exam can no longer be cancelled.' : 'Could not cancel the exam. Please try again.');
      return;
    }
    toast.success('Exam cancelled');
    setDialog({ kind: 'none' });
    void load();
  }

  const isLoading = loading || authLoading || !gymId;
  const linkProfile = role !== 'trainer';

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-display sm:text-4xl">{t('karate.beltsTitle')}</h1>
          <p className="mt-2 max-w-2xl text-muted">
            Schedule belt exams, record the results and keep every promotion in the history.
            {!canRecord && role ? ' Results are recorded by the owner or reception.' : ''}
          </p>
        </div>
        <Button
          type="button"
          variant="primary"
          size="md"
          arrow={false}
          magnetic={false}
          icon={<CalendarPlus className="size-4" aria-hidden="true" />}
          disabled={isLoading || Boolean(error)}
          onClick={() => setDialog({ kind: 'schedule' })}
        >
          Schedule exam
        </Button>
      </header>

      {error && (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-3xl border border-danger/40 bg-danger/15 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-semibold text-danger">{error}</p>
          <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={() => void load()}>
            {t('actions.retry')}
          </Button>
        </div>
      )}

      <section aria-label="Belt exams at a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          index={0}
          label="Upcoming exams"
          value={isLoading || error ? null : upcoming.length}
          icon={<CalendarClock className="size-5" aria-hidden="true" />}
          highlight
          loading={isLoading}
        />
        <StatCard
          index={1}
          label="Waiting for a result"
          value={isLoading || error ? null : overdue.length}
          icon={<ClipboardCheck className="size-5" aria-hidden="true" />}
          hint="Exam date has passed"
          loading={isLoading}
        />
        <StatCard
          index={2}
          label="Promotions"
          value={isLoading || error ? null : promotions}
          icon={<Medal className="size-5" aria-hidden="true" />}
          hint="Belts earned this month"
          loading={isLoading}
        />
        <StatCard
          index={3}
          label="Pass rate"
          value={isLoading || error ? null : passRate}
          suffix="%"
          icon={<TrendingUp className="size-5" aria-hidden="true" />}
          hint="All recorded exams"
          loading={isLoading}
        />
      </section>

      {!isLoading && !error && overdue.length > 0 && (
        <Section title="Waiting for a result" hint="These exams are over. Record Pass or Fail so the belt history stays correct.">
          <ul className="flex flex-col gap-3">
            {overdue.map((exam) => (
              <ExamRow
                key={exam.id}
                exam={exam}
                today={today}
                overdue
                canRecord={canRecord}
                linkProfile={linkProfile}
                onRecord={() => setDialog({ kind: 'result', exam })}
                onCancel={() => setDialog({ kind: 'cancel', exam })}
                onFee={() => setDialog({ kind: 'fee', exam })}
              />
            ))}
          </ul>
        </Section>
      )}

      <Section title="Upcoming exams" hint="Sorted by date, the nearest exam first.">
        {isLoading ? (
          <div role="status" aria-label={t('states.loading')} className="flex flex-col gap-3">
            <div className="skeleton h-20" />
            <div className="skeleton h-20" />
          </div>
        ) : error ? null : upcoming.length === 0 ? (
          <WidgetState tone="empty" title="No exams scheduled" text="Schedule an exam when a student is ready for the next belt." />
        ) : (
          <ul className="flex flex-col gap-3">
            {upcoming.map((exam) => (
              <ExamRow
                key={exam.id}
                exam={exam}
                today={today}
                canRecord={canRecord}
                linkProfile={linkProfile}
                onRecord={() => setDialog({ kind: 'result', exam })}
                onCancel={() => setDialog({ kind: 'cancel', exam })}
                onFee={() => setDialog({ kind: 'fee', exam })}
              />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Belt history" hint="Every recorded exam, newest first.">
        {isLoading ? (
          <div role="status" aria-label={t('states.loading')} className="flex flex-col gap-3">
            <div className="skeleton h-16" />
            <div className="skeleton h-16" />
            <div className="skeleton h-16" />
          </div>
        ) : error ? null : history.length === 0 ? (
          <WidgetState tone="empty" title="No results yet" text="Passed and failed exams will appear here as a timeline." />
        ) : (
          <>
            <div className="max-w-sm">
              <Select
                label="Student"
                options={memberOptions}
                value={memberFilter}
                onChange={(event) => {
                  setMemberFilter(event.target.value);
                  setShown(HISTORY_STEP);
                }}
              />
            </div>

            <ol className="relative flex flex-col gap-5 border-l border-border/40 pl-6">
              {timeline.slice(0, shown).map((exam) => (
                <li key={exam.id} className="relative">
                  <span
                    aria-hidden="true"
                    className={cn('absolute -left-[1.95rem] top-1.5 size-3 rounded-full', exam.result === 'pass' ? 'bg-accent' : 'bg-danger')}
                  />
                  <p className="font-mono text-[13px] tabular-nums text-muted">{formatDate(exam.date)}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
                    {linkProfile ? (
                      <Link href={`/members/${exam.member.id}`} className="rounded-md font-semibold transition-colors duration-300 ease-out-expo hover:text-accent">
                        {exam.member.name}
                      </Link>
                    ) : (
                      <span className="font-semibold">{exam.member.name}</span>
                    )}
                    <BeltMove from={exam.from_belt} to={exam.to_belt} />
                    <ResultBadge result={exam.result} />
                  </div>
                  {exam.result === 'pass' && (
                    <p className="mt-1 text-sm text-muted">
                      Promoted to the {BELTS.find((belt) => belt.key === exam.to_belt)?.label ?? ''} belt.
                    </p>
                  )}
                  {exam.fee_amount > 0 && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
                      <FeeLine exam={exam} />
                      {canRecord && feeBalance(exam) > 0 && (
                        <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={() => setDialog({ kind: 'fee', exam })}>
                          Receive fee
                        </Button>
                      )}
                    </div>
                  )}
                  {exam.note && <p className="mt-1 text-sm text-muted">{exam.note}</p>}
                </li>
              ))}
            </ol>

            {timeline.length > shown && (
              <div>
                <Button type="button" variant="secondary" size="sm" arrow={false} magnetic={false} onClick={() => setShown((count) => count + HISTORY_STEP)}>
                  Show more
                </Button>
              </div>
            )}
          </>
        )}
      </Section>

      {dialog.kind === 'schedule' && gymId && profile && (
        <ScheduleDialog
          gymId={gymId}
          profileId={profile.id}
          students={data?.students ?? []}
          pendingMemberIds={pendingMemberIds}
          onClose={() => setDialog({ kind: 'none' })}
          onSaved={() => void load()}
        />
      )}

      {dialog.kind === 'result' && gymId && profile && (
        <ResultDialog
          key={dialog.exam.id}
          exam={dialog.exam}
          gymId={gymId}
          profileId={profile.id}
          onClose={() => setDialog({ kind: 'none' })}
          onSaved={() => void load()}
        />
      )}

      {dialog.kind === 'fee' && gymId && (
        <FeeDialog key={dialog.exam.id} exam={dialog.exam} gymId={gymId} onClose={() => setDialog({ kind: 'none' })} onSaved={() => void load()} />
      )}

      <ConfirmModal
        open={dialog.kind === 'cancel'}
        onClose={() => setDialog({ kind: 'none' })}
        onConfirm={() => (dialog.kind === 'cancel' ? cancelExam(dialog.exam) : undefined)}
        title="Cancel this exam?"
        description={dialog.kind === 'cancel' ? `${dialog.exam.member.name}'s exam on ${formatDate(dialog.exam.date)} will be removed.` : undefined}
        confirmLabel="Cancel exam"
        cancelLabel="Keep it"
        destructive
        loading={cancelling}
      />
    </div>
  );
}
