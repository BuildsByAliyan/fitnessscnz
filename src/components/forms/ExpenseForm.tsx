'use client';

import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import Image from 'next/image';
import { Lock, X } from 'lucide-react';
import { toast } from 'sonner';
import { GYM_ASSETS_BUCKET, prepareImage, removeGymImages, validateImageFile } from '@/components/forms/MachineIssueForm';
import { Button } from '@/components/ui/Button';
import { FileInput, Input, Select, Textarea, type SelectOption } from '@/components/ui/Input';
import { t } from '@/constants/translations';
import { createClient } from '@/lib/supabase/client';
import { cn, formatPKR, todayKarachi } from '@/lib/utils';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  EXPENSE_SECTIONS,
  EXPENSE_SECTION_LABELS,
  expenseSchema,
  type Expense,
} from '@/types/expense';

/*
 * Add or edit an expense (owner only; the database rules enforce it).
 *
 * The receipt photo is stored as <gym>/expenses/<expense id>.jpg, so the expenses table needs no extra column.
 * Expenses that were created from a machine repair are locked here: change them from the machine page.
 */

/** Storage path of the receipt photo of an expense. The expense id is the file name. */
export function receiptPath(gymId: string, expenseId: string): string {
  return `${gymId}/expenses/${expenseId}.jpg`;
}

export interface ExpenseFormProps {
  gymId: string;
  /** The logged-in profile id (created_by). */
  profileId: string;
  /** Set to edit this expense. Leave out to add a new one. */
  expense?: Expense | null;
  /** Public URL of the receipt that is already saved for this expense, if any. */
  receiptUrl?: string | null;
  onSuccess: (expense: Expense) => void;
  onCancel?: () => void;
  className?: string;
}

const CATEGORY_OPTIONS: readonly SelectOption[] = EXPENSE_CATEGORIES.map((value) => ({ value, label: EXPENSE_CATEGORY_LABELS[value] }));

const SECTION_HINTS: Record<(typeof EXPENSE_SECTIONS)[number], string> = {
  gym: 'Only for the gym',
  karate: 'Only for karate',
  general: 'Shared by both',
};

type Field = 'category' | 'section' | 'amount' | 'date' | 'note' | 'receipt' | 'form';

export function ExpenseForm({ gymId, profileId, expense = null, receiptUrl = null, onSuccess, onCancel, className }: ExpenseFormProps) {
  const today = todayKarachi();
  const locked = expense?.maintenance_log_id != null;

  const [category, setCategory] = useState<string>(expense?.category ?? 'other');
  const [section, setSection] = useState<(typeof EXPENSE_SECTIONS)[number]>(expense?.section ?? 'general');
  const [amount, setAmount] = useState<string>(expense ? String(expense.amount) : '');
  const [date, setDate] = useState<string>(expense?.date ?? today);
  const [note, setNote] = useState<string>(expense?.note ?? '');
  const [receipt, setReceipt] = useState<File | null>(null);
  const [removeReceipt, setRemoveReceipt] = useState<boolean>(false);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [saving, setSaving] = useState<boolean>(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileInputKey, setFileInputKey] = useState<number>(0);

  // Preview of a newly chosen receipt. The object URL is released when the photo changes or the form closes.
  useEffect(() => {
    if (!receipt) {
      setPreviewUrl(null);
      return undefined;
    }
    const url = URL.createObjectURL(receipt);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [receipt]);

  const editing = expense !== null;
  const hasReceipt = Boolean(receiptUrl) && !removeReceipt;
  const title = useMemo(() => (editing ? 'Save changes' : 'Add expense'), [editing]);

  function onReceiptChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0] ?? null;
    if (!file) {
      setReceipt(null);
      setErrors((current) => ({ ...current, receipt: undefined }));
      return;
    }
    const message = validateImageFile(file);
    if (message) {
      setReceipt(null);
      setFileInputKey((key) => key + 1);
      setErrors((current) => ({ ...current, receipt: message }));
      return;
    }
    setReceipt(file);
    setErrors((current) => ({ ...current, receipt: undefined }));
  }

  function clearReceiptChoice(): void {
    setReceipt(null);
    setFileInputKey((key) => key + 1);
  }

  /** Checks the amount as soon as the field loses focus, so the owner sees the problem before saving. */
  function checkAmount(): void {
    if (amount.trim() === '') return;
    const value = Number(amount);
    let message: string | undefined;
    if (Number.isNaN(value)) message = 'Enter the amount';
    else if (!Number.isInteger(value)) message = 'Amount must be a whole number';
    else if (value <= 0) message = 'Amount must be greater than 0';
    setErrors((current) => ({ ...current, amount: message }));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving || locked) return;

    const parsed = expenseSchema.safeParse({
      category,
      amount: amount.trim() === '' ? Number.NaN : Number(amount),
      date,
      section,
      note,
    });

    if (!parsed.success) {
      const next: Partial<Record<Field, string>> = {};
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? 'form') as Field;
        next[field] ??= field === 'amount' && Number.isNaN(Number(amount)) ? 'Enter the amount' : issue.message;
      }
      setErrors(next);
      return;
    }

    const values = parsed.data;
    if (values.date > today) {
      setErrors({ date: 'The date cannot be in the future' });
      return;
    }
    if (receipt) {
      const message = validateImageFile(receipt);
      if (message) {
        setErrors({ receipt: message });
        return;
      }
    }

    setErrors({});
    setSaving(true);

    const supabase = createClient();
    const expenseId = expense?.id ?? crypto.randomUUID();
    const path = receiptPath(gymId, expenseId);
    const payload = {
      category: values.category,
      amount: values.amount,
      date: values.date,
      section: values.section,
      note: values.note ? values.note : null,
    };

    // 1. Receipt first: if it cannot be saved nothing else has changed yet.
    if (receipt) {
      try {
        const blob = await prepareImage(receipt);
        const { error: uploadError } = await supabase.storage
          .from(GYM_ASSETS_BUCKET)
          .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '60', upsert: true });
        if (uploadError) throw new Error('upload');
      } catch {
        setSaving(false);
        setErrors({ form: 'Could not upload the receipt. Check your connection and try again.' });
        return;
      }
    }

    // 2. The expense row.
    const query = editing
      ? supabase.from('expenses').update(payload).eq('id', expenseId).eq('gym_id', gymId)
      : supabase.from('expenses').insert({ ...payload, id: expenseId, gym_id: gymId, created_by: profileId });
    const { data, error } = await query.select('*').single();

    if (error || !data) {
      // A brand new expense has no receipt to keep: remove the one we just uploaded.
      if (receipt && !hasReceipt && !editing) await removeGymImages([path]);
      setSaving(false);
      setErrors({
        form:
          error?.code === '42501' || error?.code === 'PGRST116'
            ? 'Only the owner can add or change expenses.'
            : 'Could not save the expense. Check your connection and try again.',
      });
      return;
    }

    // 3. A receipt the owner asked to remove (and did not replace).
    if (editing && removeReceipt && !receipt) await removeGymImages([path]);

    toast.success(editing ? 'Expense updated' : `Expense added: ${formatPKR(values.amount)}`);
    onSuccess(data as Expense);
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} className={cn('flex flex-col gap-4', className)} noValidate>
      {locked && (
        <p className="flex items-start gap-2 rounded-2xl bg-tile p-3 text-sm text-muted">
          <Lock className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
          <span>This expense was created from a machine repair. Change the repair cost on the machine page and it updates here by itself.</span>
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Category" required options={CATEGORY_OPTIONS} value={category} disabled={locked} onChange={(event) => setCategory(event.target.value)} error={errors.category} />
        <Input
          label="Amount (Rs)"
          type="number"
          inputMode="numeric"
          required
          min={1}
          step={1}
          value={amount}
          disabled={locked}
          onChange={(event) => setAmount(event.target.value)}
          onBlur={checkAmount}
          error={errors.amount}
          hint={amount.trim() !== '' && Number.isInteger(Number(amount)) && Number(amount) > 0 ? formatPKR(Number(amount)) : 'Whole rupees only.'}
        />
      </div>

      <fieldset disabled={locked}>
        <legend className="mb-2 px-1 text-sm text-muted">Which part of the business?</legend>
        <div role="radiogroup" aria-label="Section" className="grid grid-cols-3 gap-3">
          {EXPENSE_SECTIONS.map((value) => {
            const selected = section === value;
            return (
              <button suppressHydrationWarning
                key={value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setSection(value)}
                className={cn(
                  'flex flex-col items-start gap-0.5 rounded-2xl border-2 p-3 text-start transition-colors duration-300 ease-out-expo disabled:opacity-60',
                  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  selected ? 'border-accent bg-tile' : 'border-border/40 bg-tile hover:border-border',
                )}
              >
                <span className={cn('font-semibold', selected && 'text-accent')}>{EXPENSE_SECTION_LABELS[value]}</span>
                <span className="text-[13px] text-muted">{SECTION_HINTS[value]}</span>
              </button>
            );
          })}
        </div>
        {errors.section && (
          <p role="alert" className="mt-1.5 px-1 text-[13px] text-danger">
            {errors.section}
          </p>
        )}
      </fieldset>

      <Input label="Date" type="date" required max={today} value={date} disabled={locked} onChange={(event) => setDate(event.target.value)} error={errors.date} />

      <Textarea
        label="Note (optional)"
        rows={2}
        maxLength={300}
        value={note}
        disabled={locked}
        onChange={(event) => setNote(event.target.value)}
        error={errors.note}
        hint={`For example: October electricity bill. ${note.trim().length}/300`}
      />

      {!locked && (
        <div className="flex flex-col gap-3">
          {hasReceipt && receiptUrl && !receipt && (
            <div className="flex items-center gap-3 rounded-2xl bg-tile p-3">
              <a
                href={receiptUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open the saved receipt"
                className="relative block size-16 shrink-0 overflow-hidden rounded-xl bg-near-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <Image src={receiptUrl} alt="" fill unoptimized sizes="64px" className="object-cover" />
              </a>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">Receipt saved</p>
                <p className="text-[13px] text-muted">Choose a new photo below to replace it.</p>
              </div>
              <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} onClick={() => setRemoveReceipt(true)}>
                Remove
              </Button>
            </div>
          )}
          {removeReceipt && (
            <p className="rounded-2xl bg-tile p-3 text-sm text-muted">
              The receipt will be removed when you save.{' '}
              <button suppressHydrationWarning type="button" onClick={() => setRemoveReceipt(false)} className="rounded font-semibold text-accent underline underline-offset-4">
                Keep it
              </button>
            </p>
          )}
          <FileInput
            label="Receipt photo (optional)"
            accept="image/jpeg,image/png,image/webp"
            error={errors.receipt}
            hint="JPG, PNG or WebP, up to 15 MB."
            key={fileInputKey}
            onChange={onReceiptChange}
          />
          {previewUrl && (
            <div className="flex items-center gap-3 rounded-2xl bg-tile p-3">
              <span className="relative block size-16 shrink-0 overflow-hidden rounded-xl bg-near-black">
                <Image src={previewUrl} alt="Preview of the chosen receipt" fill unoptimized sizes="64px" className="object-cover" />
              </span>
              <p className="min-w-0 flex-1 truncate text-sm text-muted">{receipt?.name}</p>
              <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} icon={<X className="size-4" aria-hidden="true" />} onClick={clearReceiptChoice} disabled={saving}>
                Remove
              </Button>
            </div>
          )}
        </div>
      )}

      {errors.form && (
        <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/15 px-4 py-3 text-sm font-semibold text-danger">
          {errors.form}
        </p>
      )}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        {onCancel && (
          <Button type="button" variant="secondary" size="md" arrow={false} magnetic={false} onClick={onCancel} disabled={saving}>
            {t('actions.cancel')}
          </Button>
        )}
        {!locked && (
          <Button type="submit" variant="primary" size="md" arrow={false} magnetic={false} loading={saving}>
            {title}
          </Button>
        )}
      </div>
    </form>
  );
}
