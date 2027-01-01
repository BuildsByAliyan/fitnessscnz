'use client';

import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import Image from 'next/image';
import { Check, Wrench, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { FileInput, Input, Select, Textarea, type SelectOption } from '@/components/ui/Input';
import { t } from '@/constants/translations';
import { getMachineImage } from '@/constants/images';
import { createClient } from '@/lib/supabase/client';
import { cn, formatDate, todayKarachi } from '@/lib/utils';
import {
  REPORTABLE_CONDITIONS,
  reportIssueSchema,
  resolveIssueSchema,
  type Machine,
  type MachineCondition,
  type MaintenanceLog,
} from '@/types/machine';

/*
 * Report a machine problem, or mark one as fixed.
 *
 * report  saves a maintenance log and sets the machine to "needs repair" or "broken" (never to a milder state).
 *         An optional photo is stored under <gym>/machines/<machine>/issues/<log id>.jpg, so no extra column is needed.
 * fix     closes a log with its repair cost. A cost above 0 creates the expense through the database trigger
 *         (maintenance_logs_sync_expense). The machine becomes "good" again once no other issue is open.
 *
 * Every step that can fail is undone if the next one fails, so a machine and its log never disagree.
 */

/* ------------------------------ Images ------------------------------ */

export const GYM_ASSETS_BUCKET = 'gym-assets';

const ACCEPTED_IMAGES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const MAX_INPUT_BYTES = 15 * 1024 * 1024;
const MAX_IMAGE_SIDE = 1280;
const JPEG_QUALITY = 0.85;

export interface MachinePicture {
  src: string;
  alt: string;
  /** True for a photo uploaded to storage (served as is), false for a bundled stock picture. */
  uploaded: boolean;
}

/**
 * The picture to show for a machine: its uploaded photo, or the stock picture that matches its name
 * (for example "Lat Pulldown" -> lat-pulldown.webp). Returns null when neither exists.
 */
export function machinePicture(machine: Pick<Machine, 'name' | 'photo_url'>): MachinePicture | null {
  if (machine.photo_url) return { src: machine.photo_url, alt: machine.name, uploaded: true };
  const slug = machine.name
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const stock = getMachineImage(slug);
  return stock ? { src: stock.src, alt: stock.alt, uploaded: false } : null;
}

/** Storage path of the photo of an issue. The log id is the file name. */
export function issuePhotoPath(gymId: string, machineId: string, logId: string): string {
  return `${gymId}/machines/${machineId}/issues/${logId}.jpg`;
}

/** Storage path of a new machine photo. */
export function machinePhotoPath(gymId: string, machineId: string): string {
  return `${gymId}/machines/${machineId}/photo-${crypto.randomUUID()}.jpg`;
}

/** Message for a file that cannot be used, or null when it is fine. */
export function validateImageFile(file: File): string | null {
  if (!(ACCEPTED_IMAGES as readonly string[]).includes(file.type)) return 'Choose a JPG, PNG or WebP photo.';
  if (file.size > MAX_INPUT_BYTES) return 'The photo is too big. Choose one under 15 MB.';
  return null;
}

/** Shrinks a photo to at most 1280 px and saves it as JPEG, so uploads stay small on a phone connection. */
export async function prepareImage(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new window.Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('The photo could not be read.'));
      element.src = url;
    });

    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The photo could not be prepared.');
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The photo could not be prepared.'))), 'image/jpeg', JPEG_QUALITY);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Uploads a photo and returns its public URL. Throws a readable message on failure. */
export async function uploadGymImage(path: string, file: File): Promise<string> {
  const blob = await prepareImage(file);
  const supabase = createClient();
  const { error } = await supabase.storage
    .from(GYM_ASSETS_BUCKET)
    .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
  if (error) throw new Error('Could not upload the photo. Check your connection and try again.');
  return supabase.storage.from(GYM_ASSETS_BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Best-effort cleanup of a photo whose database save failed. */
export async function removeGymImages(paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return;
  try {
    await createClient().storage.from(GYM_ASSETS_BUCKET).remove([...paths]);
  } catch {
    // A leftover file is harmless; the next screen never links to it.
  }
}

/* ------------------------------ Props ------------------------------ */

export type MachineOption = Pick<Machine, 'id' | 'name' | 'condition'>;

export interface MachineIssueFormProps {
  mode: 'report' | 'fix';
  gymId: string;
  /** The logged-in profile id (reported_by). */
  profileId: string;
  /** Report mode: the machines to choose from. */
  machines?: readonly MachineOption[];
  /** Report mode: select this machine first and lock the choice. */
  machineId?: string;
  /** Fix mode: the open issue and its machine. */
  fix?: { log: MaintenanceLog; machine: Machine };
  onSuccess: () => void;
  onCancel?: () => void;
  className?: string;
}

const SEVERITY_LABELS: Record<(typeof REPORTABLE_CONDITIONS)[number], { title: string; hint: string }> = {
  needs_repair: { title: 'Needs repair', hint: 'Still usable, but a fix is due' },
  broken: { title: 'Broken', hint: 'Members must not use it' },
};

/* ------------------------------ Form ------------------------------ */

export function MachineIssueForm({ mode, gymId, profileId, machines = [], machineId, fix, onSuccess, onCancel, className }: MachineIssueFormProps) {
  const today = todayKarachi();

  const [selectedMachine, setSelectedMachine] = useState<string>(machineId ?? '');
  const [severity, setSeverity] = useState<(typeof REPORTABLE_CONDITIONS)[number]>('needs_repair');
  const [issue, setIssue] = useState<string>('');
  const [date, setDate] = useState<string>(today);
  const [photo, setPhoto] = useState<File | null>(null);

  const [cost, setCost] = useState<string>('0');
  const [fixedDate, setFixedDate] = useState<string>(today);
  const [nextService, setNextService] = useState<string>('');

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<boolean>(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileInputKey, setFileInputKey] = useState<number>(0);

  // A small preview of the chosen photo. The object URL is released when the photo changes or the form closes.
  useEffect(() => {
    if (!photo) {
      setPreviewUrl(null);
      return undefined;
    }
    const url = URL.createObjectURL(photo);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function onPhotoChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0] ?? null;
    if (!file) {
      setPhoto(null);
      setErrors((current) => ({ ...current, photo: '' }));
      return;
    }
    const message = validateImageFile(file);
    if (message) {
      setPhoto(null);
      setFileInputKey((key) => key + 1);
      setErrors((current) => ({ ...current, photo: message }));
      return;
    }
    setPhoto(file);
    setErrors((current) => ({ ...current, photo: '' }));
  }

  function removePhoto(): void {
    setPhoto(null);
    setFileInputKey((key) => key + 1);
  }

  const machineOptions = useMemo<SelectOption[]>(() => machines.map((machine) => ({ value: machine.id, label: machine.name })), [machines]);

  function fail(next: Record<string, string>): void {
    setErrors(next);
    setSaving(false);
  }

  /* ----- report ----- */
  async function submitReport(): Promise<void> {
    const parsed = reportIssueSchema.safeParse({ machine_id: selectedMachine, issue, date, condition: severity });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const item of parsed.error.issues) next[String(item.path[0] ?? 'form')] ??= item.message;
      setErrors(next);
      return;
    }
    if (photo) {
      const message = validateImageFile(photo);
      if (message) {
        setErrors({ photo: message });
        return;
      }
    }

    const values = parsed.data;
    const machine = machines.find((item) => item.id === values.machine_id);
    if (!machine) {
      setErrors({ machine_id: 'Choose a machine' });
      return;
    }

    setErrors({});
    setSaving(true);

    const supabase = createClient();
    const logId = crypto.randomUUID();
    const photoPath = photo ? issuePhotoPath(gymId, machine.id, logId) : null;

    // 1. Photo first: if it cannot be saved nothing else has changed yet.
    if (photo && photoPath) {
      try {
        await uploadGymImage(photoPath, photo);
      } catch (caught) {
        fail({ form: caught instanceof Error ? caught.message : 'Could not upload the photo.' });
        return;
      }
    }

    // 2. The machine gets the worse of its old and the reported condition.
    const nextCondition: MachineCondition = machine.condition === 'broken' || values.condition === 'broken' ? 'broken' : 'needs_repair';
    const { error: machineError } = await supabase.from('machines').update({ condition: nextCondition }).eq('id', machine.id).eq('gym_id', gymId).select('id').single();
    if (machineError) {
      await removeGymImages(photoPath ? [photoPath] : []);
      fail({ form: machineError.code === 'PGRST116' ? 'You are not allowed to report issues.' : 'Could not update the machine. Check your connection and try again.' });
      return;
    }

    // 3. The log. If this fails the machine goes back to its old condition.
    const { error: logError } = await supabase
      .from('maintenance_logs')
      .insert({ id: logId, gym_id: gymId, machine_id: machine.id, issue: values.issue, reported_by: profileId, date: values.date })
      .select('id')
      .single();
    if (logError) {
      await supabase.from('machines').update({ condition: machine.condition }).eq('id', machine.id).eq('gym_id', gymId);
      await removeGymImages(photoPath ? [photoPath] : []);
      fail({ form: 'Could not save the issue. Check your connection and try again.' });
      return;
    }

    toast.success(`Issue reported for ${machine.name}`);
    onSuccess();
  }

  /* ----- fix ----- */
  async function submitFix(): Promise<void> {
    if (!fix) return;
    const { log, machine } = fix;

    const amount = cost.trim() === '' ? 0 : Number(cost);
    const parsed = resolveIssueSchema.safeParse({ log_id: log.id, repair_cost: amount, fixed_date: fixedDate, next_service: nextService });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const item of parsed.error.issues) next[String(item.path[0] ?? 'form')] ??= item.message;
      setErrors(next);
      return;
    }

    const values = parsed.data;
    const lastService = machine.last_service && machine.last_service > values.fixed_date ? machine.last_service : values.fixed_date;

    if (values.fixed_date < log.date) {
      setErrors({ fixed_date: 'The repair cannot be before the issue was reported' });
      return;
    }
    if (values.fixed_date > today) {
      setErrors({ fixed_date: 'The date cannot be in the future' });
      return;
    }
    if (values.next_service && values.next_service < lastService) {
      setErrors({ next_service: `Choose a date on or after ${formatDate(lastService)}` });
      return;
    }

    setErrors({});
    setSaving(true);
    const supabase = createClient();

    // 1. Close the log. Only a log that is still open can be closed, so a double click cannot count the cost twice.
    const { error: logError } = await supabase
      .from('maintenance_logs')
      .update({ repair_cost: values.repair_cost, fixed_date: values.fixed_date })
      .eq('id', log.id)
      .eq('gym_id', gymId)
      .is('fixed_date', null)
      .select('id')
      .single();
    if (logError) {
      fail({
        form:
          logError.code === 'PGRST116'
            ? 'This issue was already marked as fixed, or you are not allowed to change it.'
            : 'Could not save the repair. Check your connection and try again.',
      });
      return;
    }

    // 2. Is this the last open issue of the machine?
    const { count: otherOpen, error: countError } = await supabase
      .from('maintenance_logs')
      .select('id', { count: 'exact', head: true })
      .eq('gym_id', gymId)
      .eq('machine_id', machine.id)
      .is('fixed_date', null)
      .neq('id', log.id);

    const undoLog = async (): Promise<void> => {
      // Removing the fix also removes the expense, through the same trigger.
      await supabase.from('maintenance_logs').update({ repair_cost: 0, fixed_date: null }).eq('id', log.id).eq('gym_id', gymId);
    };

    if (countError) {
      await undoLog();
      fail({ form: 'Could not check the machine. Nothing was saved. Please try again.' });
      return;
    }

    // 3. The machine: serviced today, and good again when nothing else is open.
    // An old service plan that lies before the new service date is dropped (the database requires next >= last).
    let planned: string | null = values.next_service ? values.next_service : machine.next_service;
    if (planned && planned < lastService) planned = null;

    const { error: machineError } = await supabase
      .from('machines')
      .update({
        condition: (otherOpen ?? 0) === 0 ? 'good' : machine.condition,
        last_service: lastService,
        next_service: planned,
      })
      .eq('id', machine.id)
      .eq('gym_id', gymId)
      .select('id')
      .single();

    if (machineError) {
      await undoLog();
      fail({ form: 'The machine could not be updated, so the repair was not saved. Please try again.' });
      return;
    }

    toast.success(values.repair_cost > 0 ? 'Marked as fixed and the repair cost was added to expenses' : 'Marked as fixed');
    onSuccess();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;
    if (mode === 'report') await submitReport();
    else await submitFix();
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} className={cn('flex flex-col gap-4', className)} noValidate>
      {mode === 'report' ? (
        <>
          <Select
            label="Machine"
            required
            options={machineOptions}
            placeholderOption="Choose a machine"
            value={selectedMachine}
            disabled={Boolean(machineId)}
            onChange={(event) => setSelectedMachine(event.target.value)}
            error={errors.machine_id}
          />

          <fieldset>
            <legend className="mb-2 px-1 text-sm text-muted">How bad is it?</legend>
            <div role="radiogroup" aria-label="Severity" className="grid grid-cols-2 gap-3">
              {REPORTABLE_CONDITIONS.map((value) => {
                const selected = severity === value;
                return (
                  <button suppressHydrationWarning
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setSeverity(value)}
                    className={cn(
                      'flex flex-col items-start gap-0.5 rounded-2xl border-2 p-3 text-start transition-colors duration-300 ease-out-expo',
                      'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                      selected
                        ? value === 'broken'
                          ? 'border-danger bg-danger/15'
                          : 'border-warning bg-warning/15'
                        : 'border-border/40 bg-tile hover:border-border',
                    )}
                  >
                    <span className={cn('font-semibold', selected && (value === 'broken' ? 'text-danger' : 'text-warning'))}>{SEVERITY_LABELS[value].title}</span>
                    <span className="text-[13px] text-muted">{SEVERITY_LABELS[value].hint}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <Textarea
            label="What is wrong?"
            required
            rows={3}
            maxLength={500}
            value={issue}
            onChange={(event) => setIssue(event.target.value)}
            error={errors.issue}
            hint={`For example: belt slips while running. ${issue.trim().length}/500`}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Date noticed" type="date" required max={today} value={date} onChange={(event) => setDate(event.target.value)} error={errors.date} />
            <FileInput
              label="Photo (optional)"
              accept={ACCEPTED_IMAGES.join(',')}
              error={errors.photo}
              hint="JPG, PNG or WebP, up to 15 MB. Shows in the issue history."
              key={fileInputKey}
              onChange={onPhotoChange}
            />
          </div>

          {previewUrl && (
            <div className="flex items-center gap-3 rounded-2xl bg-tile p-3">
              <span className="relative block size-16 shrink-0 overflow-hidden rounded-xl bg-surface">
                <Image src={previewUrl} alt="Preview of the chosen photo" fill unoptimized sizes="64px" className="object-cover" />
              </span>
              <p className="min-w-0 flex-1 truncate text-sm text-muted">{photo?.name}</p>
              <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} icon={<X className="size-4" aria-hidden="true" />} onClick={removePhoto} disabled={saving}>
                Remove
              </Button>
            </div>
          )}
        </>
      ) : fix ? (
        <>
          <div className="rounded-2xl bg-tile p-4">
            <p className="text-sm text-muted">
              {fix.machine.name} · reported {formatDate(fix.log.date)}
            </p>
            <p className="mt-1 whitespace-pre-wrap font-semibold">{fix.log.issue}</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Repair cost (Rs)"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={cost}
              onChange={(event) => setCost(event.target.value)}
              error={errors.repair_cost}
              hint="Use 0 if the repair was free."
            />
            <Input
              label="Fixed on"
              type="date"
              required
              min={fix.log.date}
              max={today}
              value={fixedDate}
              onChange={(event) => setFixedDate(event.target.value)}
              error={errors.fixed_date}
            />
          </div>

          <Input
            label="Next service (optional)"
            type="date"
            value={nextService}
            onChange={(event) => setNextService(event.target.value)}
            error={errors.next_service}
            hint="Plan the next check-up of this machine."
          />

          <p className="flex items-start gap-2 rounded-2xl bg-tile p-3 text-sm text-muted">
            <Wrench className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
            <span>A repair cost above 0 is added to the expenses automatically. The machine becomes Good again when no other issue is open.</span>
          </p>
        </>
      ) : null}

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
        <Button
          type="submit"
          variant="primary"
          size="md"
          arrow={false}
          magnetic={false}
          loading={saving}
          icon={mode === 'fix' ? <Check className="size-4" aria-hidden="true" /> : undefined}
        >
          {mode === 'report' ? 'Report issue' : 'Mark as fixed'}
        </Button>
      </div>
    </form>
  );
}
