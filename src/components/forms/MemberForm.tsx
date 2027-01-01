'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import Image from 'next/image';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  Camera,
  CalendarDays,
  Dumbbell,
  HeartPulse,
  MapPin,
  Medal,
  MessageCircle,
  Phone,
  Trash2,
  User,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea, type SelectOption } from '@/components/ui/Input';
import { BELTS, FEATURES, GENDER_LABELS, GENDERS, MEMBER_TYPE_LABELS, MEMBER_TYPES } from '@/constants/config';
import { t } from '@/constants/translations';
import { nextExpiry } from '@/lib/fees';
import { createClient } from '@/lib/supabase/client';
import { cn, formatClock, formatDate, formatPKR, initials, todayKarachi } from '@/lib/utils';
import {
  newMemberSchema,
  type Batch,
  type Member,
  type MemberType,
  type NewMemberInput,
  type Package,
} from '@/types/member';

/* ------------------------------ Public API ------------------------------ */

export interface MemberFormProps {
  /** "create" adds a new member (POST /api/members). "edit" changes an existing one (PATCH /api/members). */
  mode: 'create' | 'edit';
  /** gym_id of the logged-in user. Photos are stored in the folder of this gym. */
  gymId: string;
  /** Packages of the gym. Inactive ones are hidden. */
  packages: readonly Package[];
  /** Batches of the gym. Inactive ones are hidden. */
  batches: readonly Batch[];
  /** The member being edited. Required in edit mode. */
  member?: Member;
  /** Which type is selected first in create mode. */
  defaultType?: MemberType;
  /** Called with the saved member after a successful save. */
  onSuccess: (member: Member) => void;
  onCancel?: () => void;
  className?: string;
}

/* ------------------------------ Photo handling ------------------------------ */

/** A chosen photo with the crop the user picked. The crop is always a square. */
interface PhotoDraft {
  file: File;
  /** 1 = the biggest possible square, higher = zoomed in. */
  zoom: number;
  /** Horizontal and vertical position of the square inside the image, 0 to 1. */
  fx: number;
  fy: number;
}

const PHOTO_BUCKET = 'member-photos';
const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp';
const PHOTO_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];
const PHOTO_MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const PHOTO_PREVIEW_PX = 448;
const PHOTO_EXPORT_PX = 640;
const PHOTO_MAX_ZOOM = 3;
const PHOTO_KEY_STEP = 0.05;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function loadImage(file: File): Promise<{ image: HTMLImageElement; revoke: () => void }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new window.Image();
    image.onload = () => resolve({ image, revoke: () => URL.revokeObjectURL(url) });
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This file is not a readable image.'));
    };
    image.src = url;
  });
}

/** Draws the chosen square of the image into a square canvas. Used by the preview and by the upload. */
function drawCrop(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  size: number,
  crop: Pick<PhotoDraft, 'zoom' | 'fx' | 'fy'>,
): void {
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const side = Math.min(width, height) / crop.zoom;

  context.fillStyle = '#141414';
  context.fillRect(0, 0, size, size);
  context.drawImage(image, (width - side) * crop.fx, (height - side) * crop.fy, side, side, 0, 0, size, size);
}

async function exportCroppedPhoto(draft: PhotoDraft): Promise<Blob> {
  const { image, revoke } = await loadImage(draft.file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = PHOTO_EXPORT_PX;
    canvas.height = PHOTO_EXPORT_PX;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Your browser cannot prepare the photo.');
    drawCrop(context, image, PHOTO_EXPORT_PX, draft);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Could not prepare the photo.'))),
        'image/jpeg',
        0.86,
      );
    });
  } finally {
    revoke();
  }
}

interface PhotoPickerProps {
  name: string;
  existingUrl: string | null;
  draft: PhotoDraft | null;
  onDraftChange: (draft: PhotoDraft | null) => void;
  onRemoveExisting: () => void;
  error: string | null;
  onError: (message: string | null) => void;
  disabled: boolean;
}

/** Photo upload with a square preview. Drag the preview (or use the arrow keys) to move it, the slider to zoom. */
function PhotoPicker({
  name,
  existingUrl,
  draft,
  onDraftChange,
  onRemoveExisting,
  error,
  onError,
  disabled,
}: PhotoPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [imageReady, setImageReady] = useState<boolean>(false);
  const [photoBroken, setPhotoBroken] = useState<boolean>(false);

  const file = draft?.file ?? null;

  // Load the chosen file into an image element for the canvas preview.
  useEffect(() => {
    if (!file) {
      imageRef.current = null;
      setImageReady(false);
      return;
    }
    let cancelled = false;
    let revoke: (() => void) | null = null;

    loadImage(file)
      .then((loaded) => {
        if (cancelled) {
          loaded.revoke();
          return;
        }
        revoke = loaded.revoke;
        imageRef.current = loaded.image;
        setImageReady(true);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        onError(reason instanceof Error ? reason.message : 'This file is not a readable image.');
        onDraftChange(null);
      });

    return () => {
      cancelled = true;
      revoke?.();
    };
  }, [file, onDraftChange, onError]);

  // Redraw the preview whenever the crop changes.
  const zoom = draft?.zoom ?? 1;
  const fx = draft?.fx ?? 0.5;
  const fy = draft?.fy ?? 0.5;
  useEffect(() => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image || !imageReady) return;
    const context = canvas.getContext('2d');
    if (context) drawCrop(context, image, PHOTO_PREVIEW_PX, { zoom, fx, fy });
  }, [imageReady, zoom, fx, fy]);

  const handleFile = (event: ChangeEvent<HTMLInputElement>): void => {
    const chosen = event.target.files?.[0] ?? null;
    event.target.value = '';
    if (!chosen) return;

    if (!PHOTO_TYPES.includes(chosen.type)) {
      onError('Choose a JPG, PNG or WebP photo.');
      return;
    }
    if (chosen.size > PHOTO_MAX_SOURCE_BYTES) {
      onError('The photo is bigger than 10 MB. Choose a smaller one.');
      return;
    }
    onError(null);
    onDraftChange({ file: chosen, zoom: 1, fx: 0.5, fy: 0.5 });
  };

  const move = useCallback(
    (dx: number, dy: number): void => {
      if (!draft) return;
      onDraftChange({ ...draft, fx: clamp01(draft.fx + dx), fy: clamp01(draft.fy + dy) });
    },
    [draft, onDraftChange],
  );

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!draft || disabled) return;
    dragRef.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const last = dragRef.current;
    const image = imageRef.current;
    if (!last || !draft || !image) return;

    const box = event.currentTarget.getBoundingClientRect();
    const side = Math.min(image.naturalWidth, image.naturalHeight) / draft.zoom;
    const spareX = image.naturalWidth - side;
    const spareY = image.naturalHeight - side;
    // Dragging the picture to the right means the visible square moves to the left in the image.
    const toImage = side / box.width;
    const dx = spareX > 0 ? (-(event.clientX - last.x) * toImage) / spareX : 0;
    const dy = spareY > 0 ? (-(event.clientY - last.y) * toImage) / spareY : 0;

    dragRef.current = { x: event.clientX, y: event.clientY };
    move(dx, dy);
  };

  const endDrag = (): void => {
    dragRef.current = null;
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (!draft) return;
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [-PHOTO_KEY_STEP, 0],
      ArrowRight: [PHOTO_KEY_STEP, 0],
      ArrowUp: [0, -PHOTO_KEY_STEP],
      ArrowDown: [0, PHOTO_KEY_STEP],
    };
    const step = steps[event.key];
    if (!step) return;
    event.preventDefault();
    move(step[0], step[1]);
  };

  const hasPhoto = Boolean(draft) || (Boolean(existingUrl) && !photoBroken);

  return (
    <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
      <div
        role={draft ? 'group' : undefined}
        tabIndex={draft ? 0 : undefined}
        aria-label={draft ? 'Photo preview. Use the arrow keys to move the picture.' : undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={handleKeyDown}
        className={cn(
          'relative size-40 shrink-0 overflow-hidden rounded-3xl border border-border/40 bg-near-black sm:size-44',
          draft && 'cursor-grab touch-none active:cursor-grabbing',
        )}
      >
        {draft ? (
          <canvas ref={canvasRef} width={PHOTO_PREVIEW_PX} height={PHOTO_PREVIEW_PX} className="size-full" />
        ) : existingUrl && !photoBroken ? (
          <Image
            src={existingUrl}
            alt={`Photo of ${name || 'the member'}`}
            fill
            sizes="176px"
            unoptimized
            onError={() => setPhotoBroken(true)}
            className="object-cover"
          />
        ) : (
          <span className="flex size-full flex-col items-center justify-center gap-2 text-muted-gray">
            <span className="text-3xl font-semibold text-accent">{name.trim() ? initials(name) : <User className="size-9" aria-hidden="true" />}</span>
            <span className="text-[13px]">No photo yet</span>
          </span>
        )}
      </div>

      <div className="flex w-full min-w-0 flex-col gap-4">
        <input suppressHydrationWarning
          ref={inputRef}
          type="file"
          accept={PHOTO_ACCEPT}
          onChange={handleFile}
          disabled={disabled}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
        />

        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            variant="secondary"
            size="md"
            arrow={false}
            magnetic={false}
            icon={<Camera className="size-4" aria-hidden="true" />}
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            {hasPhoto ? 'Change photo' : 'Choose photo'}
          </Button>
          {hasPhoto && (
            <Button
              type="button"
              variant="ghost"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<Trash2 className="size-4" aria-hidden="true" />}
              disabled={disabled}
              onClick={() => {
                if (draft) onDraftChange(null);
                else onRemoveExisting();
                onError(null);
              }}
            >
              Remove
            </Button>
          )}
        </div>

        {draft ? (
          <label className="flex max-w-xs flex-col gap-2 text-[13px] text-muted">
            Zoom
            <input suppressHydrationWarning
              type="range"
              min={1}
              max={PHOTO_MAX_ZOOM}
              step={0.05}
              value={draft.zoom}
              disabled={disabled}
              onChange={(event) => onDraftChange({ ...draft, zoom: Number(event.target.value) })}
              className="h-2 w-full cursor-pointer accent-accent"
            />
            <span>Drag the picture to move it. The square you see is what gets saved.</span>
          </label>
        ) : (
          <p className="text-[13px] text-muted">JPG, PNG or WebP, up to 10 MB. A clear face photo works best for the member card.</p>
        )}

        {error && (
          <p role="alert" className="flex items-start gap-1.5 text-sm text-danger">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ Layout helpers ------------------------------ */

function Section({
  step,
  title,
  hint,
  icon,
  children,
}: {
  step: number;
  title: string;
  hint?: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-3xl border border-border/40 bg-surface p-5 sm:p-7" aria-labelledby={`member-section-${step}`}>
      <header className="mb-5 flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-tile text-accent [&>svg]:size-5"
        >
          {icon}
        </span>
        <div className="min-w-0">
          <h2 id={`member-section-${step}`} className="text-lg font-semibold tracking-display">
            {title}
          </h2>
          {hint && <p className="mt-0.5 text-[13px] text-muted">{hint}</p>}
        </div>
      </header>
      {children}
    </section>
  );
}

const TYPE_ICONS: Record<MemberType, ReactNode> = {
  gym: <Dumbbell className="size-4" aria-hidden="true" />,
  karate: <Medal className="size-4" aria-hidden="true" />,
};

const BELT_OPTIONS: readonly SelectOption[] = BELTS.map((belt) => ({ value: belt.key, label: belt.label }));
const GENDER_OPTIONS: readonly SelectOption[] = GENDERS.map((gender) => ({ value: gender, label: GENDER_LABELS[gender] }));

/** Fields that are sent to the server on edit when they changed. */
const EDIT_LOCKED_FIELDS: ReadonlyArray<keyof NewMemberInput> = ['type', 'join_date'];

type ApiFailure = { error?: unknown; fields?: unknown };

function readFieldErrors(payload: ApiFailure | null): Array<[keyof NewMemberInput, string]> {
  if (!payload || typeof payload.fields !== 'object' || payload.fields === null) return [];
  const known = new Set<string>(Object.keys(newMemberSchema.shape));
  return Object.entries(payload.fields as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && known.has(entry[0]))
    .map(([key, message]) => [key as keyof NewMemberInput, message]);
}

/* ------------------------------ Form ------------------------------ */

export function MemberForm({
  mode,
  gymId,
  packages,
  batches,
  member,
  defaultType = 'gym',
  onSuccess,
  onCancel,
  className,
}: MemberFormProps) {
  const isEdit = mode === 'edit' && Boolean(member);

  const [photoDraft, setPhotoDraft] = useState<PhotoDraft | null>(null);
  const [photoRemoved, setPhotoRemoved] = useState<boolean>(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const defaultValues = useMemo<NewMemberInput>(
    () => ({
      type: member?.type ?? defaultType,
      name: member?.name ?? '',
      guardian_name: member?.guardian_name ?? '',
      phone: member?.phone ?? '',
      whatsapp: member?.whatsapp ?? '',
      cnic: member?.cnic ?? '',
      address: member?.address ?? '',
      dob: member?.dob ?? '',
      gender: member?.gender ?? ((member?.type ?? defaultType) === 'gym' ? 'male' : undefined),
      emergency_contact_name: member?.emergency_contact_name ?? '',
      emergency_contact_phone: member?.emergency_contact_phone ?? '',
      medical_note: member?.medical_note ?? '',
      photo_url: member?.photo_url ?? '',
      package_id: member?.package_id ?? '',
      batch_id: member?.batch_id ?? '',
      belt: member?.belt ?? (member ? undefined : defaultType === 'karate' ? 'white' : undefined),
      join_date: member?.join_date ?? todayKarachi(),
      notes: member?.notes ?? '',
    }),
    [member, defaultType],
  );

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    clearErrors,
    formState: { errors, dirtyFields },
  } = useForm<NewMemberInput>({
    resolver: zodResolver(newMemberSchema),
    defaultValues,
    mode: 'onTouched',
  });

  const type = watch('type');
  const name = watch('name');
  const packageId = watch('package_id');
  const joinDate = watch('join_date');
  const gender = watch('gender');

  const packageOptions = useMemo<SelectOption[]>(
    () =>
      packages
        .filter((pkg) => pkg.type === type && (pkg.is_active || pkg.id === member?.package_id))
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((pkg) => ({ value: pkg.id, label: `${pkg.name} - ${formatPKR(pkg.price)}` })),
    [packages, type, member?.package_id],
  );

  const batchOptions = useMemo<SelectOption[]>(
    () =>
      batches
        .filter((batch) => batch.type === type && (batch.is_active || batch.id === member?.batch_id))
        // A karate student sees the batches that fit their gender (their own audience or mixed). Gym batches are always for men.
        .filter(
          (batch) =>
            batch.id === member?.batch_id ||
            type !== 'karate' ||
            !gender ||
            batch.audience === 'mixed' ||
            batch.audience === gender,
        )
        .map((batch) => ({
          value: batch.id,
          label: `${batch.name} (${formatClock(batch.start_time)} - ${formatClock(batch.end_time)})`,
        })),
    [batches, type, gender, member?.batch_id],
  );

  const selectedPackage = useMemo(() => packages.find((pkg) => pkg.id === packageId) ?? null, [packages, packageId]);

  // With only one package to choose from, pick it for the receptionist.
  useEffect(() => {
    if (!isEdit && packageOptions.length === 1 && !packageId) {
      const only = packageOptions[0];
      if (only) setValue('package_id', only.value, { shouldValidate: false });
    }
  }, [isEdit, packageOptions, packageId, setValue]);

  const chooseType = (next: MemberType): void => {
    if (isEdit || next === type) return;
    setValue('type', next, { shouldDirty: true });
    setValue('package_id', '');
    setValue('batch_id', '');
    setValue('belt', next === 'karate' ? 'white' : undefined);
    // The gym is for men only, so gym members are always male and never pick a gender. Karate students choose.
    setValue('gender', next === 'gym' ? 'male' : undefined, { shouldDirty: true });
    clearErrors(['package_id', 'batch_id', 'guardian_name', 'gender']);
  };

  const expiryPreview = useMemo<string | null>(() => {
    if (!selectedPackage || !/^\d{4}-\d{2}-\d{2}$/.test(joinDate)) return null;
    return nextExpiry(selectedPackage, joinDate);
  }, [selectedPackage, joinDate]);

  const monthlyFee = selectedPackage ? Math.round(selectedPackage.price / Math.max(selectedPackage.duration_months, 1)) : null;
  // The admission fee is charged once, together with the first month.
  const admissionFee = selectedPackage?.admission_fee ?? 0;
  const firstPayment = monthlyFee === null ? null : monthlyFee + admissionFee;

  const uploadPhoto = async (draft: PhotoDraft): Promise<string> => {
    const blob = await exportCroppedPhoto(draft);
    const supabase = createClient();
    const path = `${gymId}/${crypto.randomUUID()}.jpg`;

    const { error } = await supabase.storage
      .from(PHOTO_BUCKET)
      .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
    if (error) throw new Error('Could not upload the photo. Check your connection and try again.');

    return supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
  };

  const submit = handleSubmit(async (values) => {
    setFormError(null);
    setPhotoError(null);

    if (!isEdit && values.type === 'karate' && !values.gender) {
      setError('gender', { message: 'Choose male or female.' });
      return;
    }

    const photoChanged = Boolean(photoDraft) || photoRemoved;
    const changedFields = (Object.keys(dirtyFields) as Array<keyof NewMemberInput>).filter(
      (key) => !EDIT_LOCKED_FIELDS.includes(key) && key !== 'photo_url',
    );
    if (isEdit && changedFields.length === 0 && !photoChanged) {
      toast.info('Nothing to save: no changes were made.');
      return;
    }

    setSubmitting(true);
    try {
      let photoUrl: string | undefined;
      if (photoDraft) {
        try {
          photoUrl = await uploadPhoto(photoDraft);
        } catch (reason) {
          setPhotoError(reason instanceof Error ? reason.message : 'Could not upload the photo.');
          return;
        }
      }

      let response: Response;
      if (isEdit && member) {
        const data: Record<string, unknown> = {};
        for (const key of changedFields) data[key] = values[key] ?? null;
        if (photoUrl !== undefined) data.photo_url = photoUrl;
        else if (photoRemoved) data.photo_url = '';

        response = await fetch('/api/members', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'edit', id: member.id, data }),
        });
      } else {
        response = await fetch('/api/members', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...values, photo_url: photoUrl ?? '' }),
        });
      }

      let payload: (ApiFailure & { member?: Member }) | null = null;
      try {
        payload = (await response.json()) as ApiFailure & { member?: Member };
      } catch {
        payload = null;
      }

      if (!response.ok || !payload?.member) {
        for (const [field, message] of readFieldErrors(payload)) setError(field, { message });
        setFormError(
          typeof payload?.error === 'string' && payload.error.length > 0
            ? payload.error
            : 'Could not save the member. Please try again.',
        );
        return;
      }

      toast.success(
        isEdit ? `${payload.member.name} was updated.` : t('members.rollAssigned', { roll: payload.member.roll_no }),
      );
      onSuccess(payload.member);
    } catch {
      setFormError('Could not reach the server. Check your internet connection and try again.');
    } finally {
      setSubmitting(false);
    }
  });

  const isKarate = type === 'karate';
  const existingPhoto = photoRemoved ? null : (member?.photo_url ?? null);

  return (
    <form onSubmit={submit} noValidate className={cn('flex flex-col gap-5', className)} aria-busy={submitting}>
      {formError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-3xl border border-danger/50 bg-danger/10 p-4 text-sm text-text"
        >
          <AlertCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
          <p>{formError}</p>
        </div>
      )}

      {/* 1. Program and package */}
      <Section
        step={1}
        title="Program and package"
        hint={isEdit ? 'The member type and joining date cannot be changed.' : 'Choose gym or karate, then the package.'}
        icon={<Dumbbell />}
      >
        <div className="flex flex-col gap-4">
          <div role="radiogroup" aria-label="Member type" className={cn('grid grid-cols-2 gap-2 rounded-full bg-tile p-1.5', !FEATURES.karate && 'hidden')}>
            {MEMBER_TYPES.map((option) => {
              const selected = type === option;
              return (
                <button suppressHydrationWarning
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={isEdit || submitting}
                  onClick={() => chooseType(option)}
                  className={cn(
                    'flex h-11 items-center justify-center gap-2 rounded-full text-sm font-semibold transition-colors duration-300 ease-out-expo',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                    selected ? 'bg-accent text-accent-ink' : 'text-muted hover:text-text',
                    isEdit && !selected && 'opacity-40',
                    'disabled:cursor-not-allowed',
                  )}
                >
                  {TYPE_ICONS[option]}
                  {MEMBER_TYPE_LABELS[option]}
                </button>
              );
            })}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Package"
              required
              placeholderOption="Choose a package"
              options={packageOptions}
              error={errors.package_id?.message}
              hint={packageOptions.length === 0 ? `No active ${type} packages yet. Ask the owner to add one.` : undefined}
              {...register('package_id')}
            />
            <Input
              label="Joining date"
              type="date"
              required
              disabled={isEdit}
              leftIcon={<CalendarDays />}
              error={errors.join_date?.message}
              {...register('join_date')}
            />
            <Select
              label="Batch (timing)"
              placeholderOption="No batch"
              options={batchOptions}
              error={errors.batch_id?.message}
              {...register('batch_id')}
            />
            {isKarate && (
              <Select
                label="Belt"
                options={BELT_OPTIONS}
                error={errors.belt?.message}
                {...register('belt', { setValueAs: (value: string) => (value === '' ? undefined : value) })}
              />
            )}
          </div>

          {selectedPackage && (
            <div className="flex flex-col gap-3 rounded-3xl bg-tile p-4 text-sm">
              {!isEdit && admissionFee > 0 && firstPayment !== null && (
                <p className="rounded-2xl bg-accent/15 px-4 py-3 font-semibold text-text">
                  {formatPKR(firstPayment)} to join (admission + first month), then {formatPKR(monthlyFee)} per month.
                </p>
              )}
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <dt className="text-[13px] text-muted">Admission fee</dt>
                  <dd className="mt-0.5 font-mono font-semibold tabular-nums">{formatPKR(admissionFee)}</dd>
                </div>
                <div>
                  <dt className="text-[13px] text-muted">Monthly fee</dt>
                  <dd className="mt-0.5 font-mono font-semibold tabular-nums">{formatPKR(monthlyFee)}</dd>
                </div>
                {!isEdit && (
                  <div>
                    <dt className="text-[13px] text-muted">First payment</dt>
                    <dd className="mt-0.5 font-mono font-semibold tabular-nums">{formatPKR(firstPayment)}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-[13px] text-muted">{isEdit ? 'Current expiry' : 'Valid until'}</dt>
                  <dd className="mt-0.5 font-mono font-semibold tabular-nums">
                    {formatDate(isEdit ? (member?.expiry_date ?? null) : expiryPreview)}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      </Section>

      {/* 2. Personal details */}
      <Section step={2} title="Personal details" hint="Name and phone are required." icon={<User />}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Full name"
            required
            autoComplete="off"
            leftIcon={<User />}
            error={errors.name?.message}
            containerClassName="sm:col-span-2"
            {...register('name')}
          />
          <Input
            label="Phone number"
            type="tel"
            inputMode="tel"
            required
            leftIcon={<Phone />}
            hint="Example: 0300 1234567"
            error={errors.phone?.message}
            {...register('phone')}
          />
          <Input
            label="WhatsApp number"
            type="tel"
            inputMode="tel"
            leftIcon={<MessageCircle />}
            hint="Leave empty if it is the same as the phone number."
            error={errors.whatsapp?.message}
            {...register('whatsapp')}
          />
          <Input
            label="CNIC / B-Form"
            inputMode="numeric"
            hint="13 digits, optional."
            error={errors.cnic?.message}
            {...register('cnic')}
          />
          <Input label="Date of birth" type="date" error={errors.dob?.message} {...register('dob')} />
          {isKarate && (
            <Select
              label="Gender"
              required
              placeholderOption="Choose"
              options={GENDER_OPTIONS}
              error={errors.gender?.message}
              {...register('gender', { setValueAs: (value: string) => (value === '' ? undefined : value) })}
            />
          )}
          <Input
            label="Address"
            leftIcon={<MapPin />}
            error={errors.address?.message}
            containerClassName="sm:col-span-2"
            {...register('address')}
          />
        </div>
      </Section>

      {/* 3. Guardian (karate only) */}
      {isKarate && (
        <Section
          step={3}
          title="Guardian"
          hint="Karate students are usually children, so the guardian's name is required."
          icon={<User />}
        >
          <Input
            label="Father / guardian name"
            required
            autoComplete="off"
            error={errors.guardian_name?.message}
            {...register('guardian_name')}
          />
        </Section>
      )}

      {/* 4. Emergency and health */}
      <Section
        step={4}
        title="Emergency and health"
        hint="Optional, but very useful if something happens at the gym."
        icon={<HeartPulse />}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Emergency contact name"
            error={errors.emergency_contact_name?.message}
            {...register('emergency_contact_name')}
          />
          <Input
            label="Emergency contact phone"
            type="tel"
            inputMode="tel"
            error={errors.emergency_contact_phone?.message}
            {...register('emergency_contact_phone')}
          />
          <Textarea
            label="Medical note"
            rows={3}
            hint="Allergies, injuries or anything the coach should know."
            error={errors.medical_note?.message}
            containerClassName="sm:col-span-2"
            {...register('medical_note')}
          />
          <Textarea
            label="Internal note"
            rows={2}
            hint="Only staff can see this."
            error={errors.notes?.message}
            containerClassName="sm:col-span-2"
            {...register('notes')}
          />
        </div>
      </Section>

      {/* 5. Photo */}
      <Section step={5} title="Photo" hint="Shown on the member card and the profile." icon={<Camera />}>
        <PhotoPicker
          name={name}
          existingUrl={existingPhoto}
          draft={photoDraft}
          onDraftChange={setPhotoDraft}
          onRemoveExisting={() => setPhotoRemoved(true)}
          error={photoError}
          onError={setPhotoError}
          disabled={submitting}
        />
      </Section>

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end">
        {onCancel && (
          <Button type="button" variant="secondary" size="lg" arrow={false} magnetic={false} disabled={submitting} onClick={onCancel}>
            {t('actions.cancel')}
          </Button>
        )}
        <Button type="submit" variant="primary" size="lg" loading={submitting}>
          {isEdit ? t('actions.save') : 'Create member'}
        </Button>
      </div>
    </form>
  );
}
