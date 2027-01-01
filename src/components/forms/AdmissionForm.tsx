'use client';

import { FEATURES } from '@/constants/config';
import { photoToSlipDataUrl, saveAdmissionSlip } from '@/lib/admissionSlip';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AlertCircle, ArrowLeft, ArrowRight, Camera, Check, Dumbbell, ImagePlus, Loader2, Swords, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SafeImage } from '@/components/ui/SafeImage';
import { Input, Select, Textarea, type SelectOption } from '@/components/ui/Input';
import { GENDERS, GENDER_LABELS, GYM_PRICING } from '@/constants/config';
import { cn, formatClock, formatPKR, normalizePkPhone, todayKarachi } from '@/lib/utils';
import type { MemberType } from '@/types/member';

/*
 * Public admission form (website). Three steps: Personal, Program and package, Photo and confirm.
 * The gym is for men only, so a gym applicant is never asked for a gender (the form sends 'male'); a karate applicant
 * chooses Male or Female. Nothing here needs a login:
 * the form posts to POST /api/admissions as multipart/form-data and the page redirects on success.
 * The packages and batches come from the public views (v_public_packages, v_public_batches); the page passes them in.
 */

/* ------------------------------ Public API ------------------------------ */

export interface AdmissionPackageOption {
  id: string;
  name: string;
  type: MemberType;
  duration_months: number;
  price: number;
  /** One-time fee charged with the first month. When the page does not pass it, the gym default is used. */
  admission_fee?: number;
}

export interface AdmissionBatchOption {
  id: string;
  name: string;
  type: MemberType;
  /** "HH:MM" or "HH:MM:SS", 24 hour. */
  start_time?: string | null;
  end_time?: string | null;
}

export interface AdmissionSubmitResult {
  id: string;
}

export interface AdmissionFormProps {
  /** Slug of the gym. Without it the server uses the default gym of this website. */
  gymSlug?: string;
  packages: readonly AdmissionPackageOption[];
  batches?: readonly AdmissionBatchOption[];
  /** Package to start with (for example from the pricing section: /admission?package=<id>). */
  initialPackageId?: string | null;
  /** Called after the request is saved. The page goes to /thank-you. */
  onSuccess: (result: AdmissionSubmitResult) => void;
  className?: string;
}

/* ------------------------------ Text ------------------------------ */

interface Copy {
  stepOf: (step: number) => string;
  steps: [string, string, string];
  stepHints: [string, string, string];
  next: string;
  back: string;
  submit: string;
  sending: string;
  fields: {
    name: string;
    phone: string;
    phoneHint: string;
    whatsapp: string;
    gender: string;
    gymOnlyHint: string;
    karateOpenHint: string;
    dob: string;
    cnic: string;
    cnicHint: string;
    address: string;
    emergencyName: string;
    emergencyPhone: string;
    program: string;
    gym: string;
    gymHint: string;
    karate: string;
    karateHint: string;
    guardian: string;
    package: string;
    noPackages: string;
    batch: string;
    batchAny: string;
    startDate: string;
    medical: string;
    notes: string;
    photo: string;
    photoHint: string;
    choosePhoto: string;
    changePhoto: string;
    removePhoto: string;
  };
  perMonth: (amount: string) => string;
  toJoin: string;
  thenMonthly: (amount: string) => string;
  payAtGym: string;
  months: (count: number) => string;
  review: string;
  reviewHint: string;
  reviewLabels: { name: string; phone: string; program: string; package: string; startDate: string; batch: string; guardian: string };
  notProvided: string;
  edit: string;
  errors: {
    required: string;
    name: string;
    phone: string;
    cnic: string;
    dob: string;
    guardian: string;
    program: string;
    gender: string;
    package: string;
    startDate: string;
    photoType: string;
    photoSize: string;
    photoUpload: string;
    photoRead: string;
    network: string;
    generic: string;
    summary: string;
  };
}

const COPY: Copy = {
  stepOf: (step) => `Step ${step} of 3`,
  steps: ['Personal', 'Program', 'Photo and confirm'],
  stepHints: ['Tell us about yourself', 'Choose what you want to join', 'Add a photo and check everything'],
  next: 'Continue',
  back: 'Back',
  submit: 'Send application',
  sending: 'Sending...',
  fields: {
    name: 'Full name',
    phone: 'Phone number',
    phoneHint: 'We will call you on this number',
    whatsapp: 'WhatsApp number (if different)',
    gender: 'Gender',
    gymOnlyHint: 'The gym is for men.',
    karateOpenHint: 'Karate is open to boys, girls, men and women.',
    dob: 'Date of birth',
    cnic: 'CNIC / B-Form (optional)',
    cnicHint: '13 digits, dashes are fine',
    address: 'Home address',
    emergencyName: 'Emergency contact name',
    emergencyPhone: 'Emergency contact phone',
    program: 'What do you want to join?',
    gym: 'Gym',
    gymHint: 'Weights, cardio and machines',
    karate: 'Karate',
    karateHint: 'Belt program with a coach',
    guardian: 'Parent or guardian name',
    package: 'Choose a package',
    noPackages: 'No packages are open for this program right now. Please call the gym.',
    batch: 'Preferred timing (optional)',
    batchAny: 'Any timing is fine',
    startDate: 'When do you want to start?',
    medical: 'Medical condition or injury (optional)',
    notes: 'Anything else we should know? (optional)',
    photo: 'Your photo (optional)',
    photoHint: 'A clear photo of your face. It is printed on your member card.',
    choosePhoto: 'Choose a photo',
    changePhoto: 'Change photo',
    removePhoto: 'Remove photo',
  },
  perMonth: (amount) => `${amount} / month`,
  toJoin: 'to join (admission + first month)',
  thenMonthly: (amount) => `then ${amount} per month`,
  payAtGym: 'You pay at the gym, not online.',
  months: (count) => (count === 1 ? '1 month' : `${count} months`),
  review: 'Please check your details',
  reviewHint: 'The gym will call you after you send this form. You pay your fee at the gym.',
  reviewLabels: {
    name: 'Name',
    phone: 'Phone',
    program: 'Program',
    package: 'Package',
    startDate: 'Start date',
    batch: 'Timing',
    guardian: 'Guardian',
  },
  notProvided: 'Not given',
  edit: 'Edit',
  errors: {
    required: 'This field is required',
    name: 'Please enter your full name',
    phone: 'Enter a valid Pakistani phone number',
    cnic: 'CNIC / B-Form must be 13 digits',
    dob: 'Date of birth cannot be in the future',
    guardian: 'Guardian name is required for karate students',
    program: 'Choose gym or karate',
    gender: 'Choose male or female',
    package: 'Choose a package',
    startDate: 'Choose a date within the next 60 days',
    photoType: 'Choose a JPG, PNG or WebP photo',
    photoSize: 'This photo is too large. Choose one under 10 MB',
    photoUpload: 'The photo is still bigger than 2 MB after resizing. Try another one',
    photoRead: 'This photo could not be read. Try another one',
    network: 'Could not reach the server. Check your internet and try again.',
    generic: 'Something went wrong. Please try again.',
    summary: 'Please fix the highlighted fields',
  },
};

/* ------------------------------ Form values and checks ------------------------------ */

interface FormValues {
  name: string;
  phone: string;
  whatsapp: string;
  gender: '' | (typeof GENDERS)[number];
  dob: string;
  cnic: string;
  address: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  type: '' | MemberType;
  package_id: string;
  batch_id: string;
  preferred_join_date: string;
  guardian_name: string;
  medical_note: string;
  notes: string;
  /** Honeypot. Real visitors never see or fill this field. */
  website: string;
}

type FieldKey = keyof FormValues | 'photo';
type Errors = Partial<Record<FieldKey, string>>;

const EMPTY_VALUES: FormValues = {
  name: '',
  phone: '',
  whatsapp: '',
  gender: '',
  dob: '',
  cnic: '',
  address: '',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  type: '',
  package_id: '',
  batch_id: '',
  preferred_join_date: '',
  guardian_name: '',
  medical_note: '',
  notes: '',
  website: '',
};

/** Which fields belong to which step (to jump back to the step with a server error). */
const STEP_FIELDS: Record<number, readonly FieldKey[]> = {
  0: ['name', 'phone', 'whatsapp', 'dob', 'cnic', 'address', 'emergency_contact_name', 'emergency_contact_phone'],
  1: ['type', 'gender', 'package_id', 'batch_id', 'preferred_join_date', 'guardian_name', 'medical_note', 'notes'],
  2: ['photo'],
};

const STEP_COUNT = 3;
const MAX_START_DAYS = 60;
const PHOTO_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];
/** The picked file may be a big phone photo: it is resized before upload. */
const PHOTO_MAX_SOURCE_BYTES = 10 * 1024 * 1024;
/** What is really sent to the server (the server accepts 2 MB). */
const PHOTO_MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const PHOTO_EXPORT_PX = 640;
const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

function addDays(day: string, delta: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + delta)).toISOString().slice(0, 10);
}

function validateStep(step: number, values: FormValues, today: string, hasPackages: boolean): Errors {
  const errors: Errors = {};
  const e = COPY.errors;

  if (step === 0) {
    if (values.name.trim().length < 2) errors.name = e.name;
    if (!values.phone.trim()) errors.phone = e.required;
    else if (normalizePkPhone(values.phone) === null) errors.phone = e.phone;
    if (values.whatsapp.trim() && normalizePkPhone(values.whatsapp) === null) errors.whatsapp = e.phone;
    if (values.emergency_contact_phone.trim() && normalizePkPhone(values.emergency_contact_phone) === null) {
      errors.emergency_contact_phone = e.phone;
    }
    if (values.cnic.trim() && !/^\d{5}-?\d{7}-?\d$/.test(values.cnic.trim())) errors.cnic = e.cnic;
    if (values.dob && values.dob > today) errors.dob = e.dob;
  }

  if (step === 1) {
    if (!values.type) errors.type = e.program;
    // Gym applicants are men, so only karate asks for a gender.
    if (values.type === 'karate' && !values.gender) errors.gender = e.gender;
    if (values.type && hasPackages && !values.package_id) errors.package_id = e.package;
    if (values.type === 'karate' && values.guardian_name.trim().length < 2) errors.guardian_name = e.guardian;
    if (values.preferred_join_date && (values.preferred_join_date < today || values.preferred_join_date > addDays(today, MAX_START_DAYS))) {
      errors.preferred_join_date = e.startDate;
    }
  }

  return errors;
}

/* ------------------------------ Photo ------------------------------ */

/** Square centre crop, 640 px, JPEG. Keeps uploads small and the card photo consistent. */
async function prepareAdmissionPhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new window.Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('read'));
      element.src = url;
    });
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    if (!side) throw new Error('read');

    const canvas = document.createElement('canvas');
    canvas.width = PHOTO_EXPORT_PX;
    canvas.height = PHOTO_EXPORT_PX;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('read');
    context.fillStyle = '#141414';
    context.fillRect(0, 0, PHOTO_EXPORT_PX, PHOTO_EXPORT_PX);
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, PHOTO_EXPORT_PX, PHOTO_EXPORT_PX);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('read'))), 'image/jpeg', 0.86);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ------------------------------ Packages ------------------------------ */

/** Packages of one program, monthly ones first (and only those when they exist). */
function packagesFor(packages: readonly AdmissionPackageOption[], type: '' | MemberType): AdmissionPackageOption[] {
  if (!type) return [];
  const ofType = packages.filter((pkg) => pkg.type === type);
  const monthly = ofType.filter((pkg) => pkg.duration_months === 1);
  return [...(monthly.length > 0 ? monthly : ofType)].sort((a, b) => a.duration_months - b.duration_months || a.price - b.price);
}

interface PackagePrice {
  /** Fee of one month. */
  monthly: number;
  /** One-time admission part of the first month (0 for karate). */
  admission: number;
  /** What the applicant pays when joining: first month plus admission. */
  joining: number;
}

function priceOf(pkg: AdmissionPackageOption): PackagePrice {
  const monthly = Math.round(pkg.price / Math.max(pkg.duration_months, 1));
  const admission = Math.max(0, pkg.admission_fee ?? (pkg.type === 'gym' ? GYM_PRICING.admissionFee : 0));
  return { monthly, admission, joining: monthly + admission };
}

/* ------------------------------ Small pieces ------------------------------ */

function ChoiceChip({
  selected,
  onClick,
  children,
  disabled,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button suppressHydrationWarning
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'h-12 min-w-[7rem] rounded-full border px-5 text-sm font-semibold transition-colors duration-300 ease-out-expo',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
        selected ? 'border-accent bg-accent text-accent-ink' : 'border-border-gray/60 bg-tile text-white hover:border-border-gray',
      )}
    >
      {children}
    </button>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/30 py-2.5 last:border-b-0">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-end text-sm font-semibold">{value}</dd>
    </div>
  );
}

/* ------------------------------ Component ------------------------------ */

export function AdmissionForm({ gymSlug, packages, batches = [], initialPackageId = null, onSuccess, className }: AdmissionFormProps) {
  const copy = COPY;
  const reduceMotion = useReducedMotion();
  const today = useMemo(() => todayKarachi(), []);

  const startPackage = useMemo(() => packages.find((pkg) => pkg.id === initialPackageId) ?? null, [packages, initialPackageId]);

  const [values, setValues] = useState<FormValues>(() => {
    // Gym only (karate switched off): the programme is always the gym, and a single gym package is chosen for the visitor.
    const onlyGym = FEATURES.karate ? [] : packagesFor(packages, 'gym');
    return {
      ...EMPTY_VALUES,
      type: startPackage?.type ?? (FEATURES.karate ? '' : 'gym'),
      package_id: startPackage?.id ?? (onlyGym.length === 1 ? (onlyGym[0]?.id ?? '') : ''),
    };
  });
  const [errors, setErrors] = useState<Errors>({});
  const [step, setStep] = useState<number>(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [done, setDone] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

  // Move the focus to the step title, so screen reader and keyboard users notice the new step.
  // Not on the first render: opening the page must not steal the focus.
  const firstRenderRef = useRef<boolean>(true);
  useEffect(() => {
    if (firstRenderRef.current) {
      firstRenderRef.current = false;
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  const set = useCallback(<K extends keyof FormValues>(key: K, value: FormValues[K]): void => {
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => (current[key] ? { ...current, [key]: undefined } : current));
    setFormError(null);
  }, []);

  // Only the monthly package is offered. Older multi-month packages show up only when a program has nothing else.
  const visiblePackages = useMemo(() => packagesFor(packages, values.type), [packages, values.type]);
  const visibleBatches = useMemo(() => (values.type ? batches.filter((batch) => batch.type === values.type) : []), [batches, values.type]);

  const batchOptions = useMemo<SelectOption[]>(
    () =>
      visibleBatches.map((batch) => {
        const time = batch.start_time && batch.end_time ? ` (${formatClock(batch.start_time)} - ${formatClock(batch.end_time)})` : '';
        return { value: batch.id, label: `${batch.name}${time}` };
      }),
    [visibleBatches],
  );

  const chooseType = (type: MemberType): void => {
    if (values.type === type) return;
    // With a single package the choice is made for the visitor.
    const only = packagesFor(packages, type);
    setValues((current) => ({ ...current, type, gender: '', package_id: only.length === 1 ? (only[0]?.id ?? '') : '', batch_id: '' }));
    setErrors((current) => ({ ...current, type: undefined, gender: undefined, package_id: undefined, batch_id: undefined }));
    setFormError(null);
  };

  /* ---- Photo ---- */

  const handlePhoto = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!PHOTO_TYPES.includes(file.type)) {
      setErrors((current) => ({ ...current, photo: copy.errors.photoType }));
      return;
    }
    if (file.size > PHOTO_MAX_SOURCE_BYTES) {
      setErrors((current) => ({ ...current, photo: copy.errors.photoSize }));
      return;
    }

    setPhotoBusy(true);
    try {
      const blob = await prepareAdmissionPhoto(file);
      if (blob.size > PHOTO_MAX_UPLOAD_BYTES) {
        setErrors((current) => ({ ...current, photo: copy.errors.photoUpload }));
        return;
      }
      setPhotoBlob(blob);
      setPhotoPreview(URL.createObjectURL(blob));
      setErrors((current) => ({ ...current, photo: undefined }));
    } catch {
      setErrors((current) => ({ ...current, photo: copy.errors.photoRead }));
    } finally {
      setPhotoBusy(false);
    }
  };

  const removePhoto = (): void => {
    setPhotoBlob(null);
    setPhotoPreview(null);
  };

  /* ---- Steps ---- */

  const goTo = (target: number): void => {
    setDirection(target > step ? 1 : -1);
    setStep(target);
  };

  const next = (): void => {
    const found = validateStep(step, values, today, visiblePackages.length > 0);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFormError(copy.errors.summary);
      return;
    }
    setFormError(null);
    goTo(Math.min(step + 1, STEP_COUNT - 1));
  };

  const back = (): void => {
    setFormError(null);
    goTo(Math.max(step - 1, 0));
  };

  /* ---- Submit ---- */

  const submit = async (): Promise<void> => {
    if (submitting || done) return;

    // Check every step again, and jump back to the first step with a problem.
    for (let index = 0; index < STEP_COUNT - 1; index += 1) {
      const found = validateStep(index, values, today, visiblePackages.length > 0);
      if (Object.keys(found).length > 0) {
        setErrors(found);
        setFormError(copy.errors.summary);
        goTo(index);
        return;
      }
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const body = new FormData();
      const data = {
        ...values,
        gym_slug: gymSlug,
        // Empty optional values are left out so the server stores nothing for them.
        // The gym is for men only, so a gym applicant is always sent as male.
        gender: values.type === 'gym' ? 'male' : values.gender || undefined,
        dob: values.dob || undefined,
        batch_id: values.batch_id || undefined,
        preferred_join_date: values.preferred_join_date || undefined,
      };
      body.append('data', JSON.stringify(data));
      if (photoBlob) body.append('photo', photoBlob, 'photo.jpg');

      const response = await fetch('/api/admissions', { method: 'POST', body });
      const payload = (await response.json().catch(() => null)) as { id?: unknown; error?: unknown; fields?: unknown } | null;

      if (response.ok) {
        setDone(true);
        const savedId = typeof payload?.id === 'string' ? payload.id : '';

        // Keep what the visitor typed in this browser tab, so the thank-you page can print the admission form.
        const slipPackage = packages.find((pkg) => pkg.id === values.package_id) ?? null;
        const slipPrice = slipPackage ? priceOf(slipPackage) : null;
        const slipBatch = batches.find((batch) => batch.id === values.batch_id) ?? null;
        const slipPhoto = await photoToSlipDataUrl(photoBlob);
        saveAdmissionSlip({
          ref: savedId ? `ADM-${savedId.replace(/-/g, '').slice(0, 8).toUpperCase()}` : `ADM-${Date.now().toString(36).toUpperCase()}`,
          submittedAt: new Date().toISOString(),
          name: values.name.trim(),
          phone: values.phone.trim(),
          whatsapp: values.whatsapp.trim(),
          gender: values.type === 'gym' ? 'Male' : values.gender ? values.gender.charAt(0).toUpperCase() + values.gender.slice(1) : '',
          dob: values.dob,
          cnic: values.cnic.trim(),
          address: values.address.trim(),
          guardianName: values.guardian_name.trim(),
          emergencyName: values.emergency_contact_name.trim(),
          emergencyPhone: values.emergency_contact_phone.trim(),
          programme: values.type === 'gym' ? 'Gym' : values.type === 'karate' ? 'Karate' : '',
          packageName: slipPackage?.name ?? '',
          feeText: slipPrice
            ? slipPrice.admission > 0
              ? `${formatPKR(slipPrice.joining)} to join, then ${formatPKR(slipPrice.monthly)} / month`
              : `${formatPKR(slipPrice.monthly)} / month`
            : '',
          batchName: slipBatch?.name ?? '',
          joinDate: values.preferred_join_date,
          medicalNote: values.medical_note.trim(),
          notes: values.notes.trim(),
          photo: slipPhoto,
        });

        onSuccess({ id: savedId });
        return;
      }

      // Show the problems of the server next to the fields, on the step they belong to.
      if (payload && typeof payload.fields === 'object' && payload.fields !== null) {
        const fromServer: Errors = {};
        for (const [key, message] of Object.entries(payload.fields as Record<string, unknown>)) {
          if (typeof message === 'string') fromServer[key as FieldKey] = message;
        }
        const failedStep = [0, 1, 2].find((index) => STEP_FIELDS[index]?.some((field) => fromServer[field]));
        if (failedStep !== undefined) {
          setErrors(fromServer);
          goTo(failedStep);
        }
      }
      setFormError(typeof payload?.error === 'string' && payload.error ? payload.error : copy.errors.generic);
    } catch {
      setFormError(copy.errors.network);
    } finally {
      setSubmitting(false);
    }
  };

  /* ---- Review text ---- */

  const chosenPackage = packages.find((pkg) => pkg.id === values.package_id) ?? null;
  const reviewPrice = (pkg: AdmissionPackageOption): string => {
    const price = priceOf(pkg);
    return price.admission > 0
      ? `${formatPKR(price.joining)} to join, then ${formatPKR(price.monthly)} / month`
      : `${formatPKR(price.monthly)} / month`;
  };
  const chosenBatch = batches.find((batch) => batch.id === values.batch_id) ?? null;

  const slide = {
    initial: { opacity: 0, x: reduceMotion ? 0 : direction * 28 },
    animate: { opacity: 1, x: 0 },
    exit: { opacity: 0, x: reduceMotion ? 0 : direction * -28 },
  };

  const progress = ((step + 1) / STEP_COUNT) * 100;

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (step === STEP_COUNT - 1) void submit();
        else next();
      }}
      className={cn('flex flex-col gap-6', className)}
      aria-busy={submitting}
    >
      {/* Honeypot: hidden from people and from screen readers, bots tend to fill it. */}
      <div aria-hidden="true" className="absolute -start-[9999px] top-auto h-0 w-0 overflow-hidden">
        <label>
          Website
          <input suppressHydrationWarning type="text" name="website" tabIndex={-1} autoComplete="off" value={values.website} onChange={(event) => set('website', event.target.value)} />
        </label>
      </div>

      {/* Progress */}
      <div>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <p className="text-[13px] font-semibold uppercase tracking-wide text-accent">{copy.stepOf(step + 1)}</p>
            <h2 ref={headingRef} tabIndex={-1} className="mt-1 text-2xl font-semibold tracking-display outline-none sm:text-3xl">
              {copy.steps[step]}
            </h2>
            <p className="mt-1 text-sm text-muted">{copy.stepHints[step]}</p>
          </div>
        </div>
        <div
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={STEP_COUNT}
          aria-valuenow={step + 1}
          aria-label={copy.stepOf(step + 1)}
          className="h-2 overflow-hidden rounded-full bg-tile"
        >
          <motion.div
            className="h-full rounded-full bg-accent"
            initial={false}
            animate={{ width: `${progress}%` }}
            transition={{ duration: reduceMotion ? 0 : 0.6, ease: EASE_OUT_EXPO }}
          />
        </div>
        <ol className="mt-3 grid grid-cols-3 gap-2 text-[12px] font-semibold text-muted">
          {copy.steps.map((label, index) => (
            <li key={label} className={cn('flex items-center gap-1.5', index <= step && 'text-text')}>
              <span
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-full text-[11px]',
                  index < step ? 'bg-accent text-accent-ink' : index === step ? 'border border-accent text-accent' : 'border border-border-gray/60',
                )}
              >
                {index < step ? <Check className="size-3" aria-hidden="true" /> : index + 1}
              </span>
              <span className="truncate">{label}</span>
            </li>
          ))}
        </ol>
      </div>

      {formError && (
        <div role="alert" className="flex items-start gap-3 rounded-3xl border border-danger/50 bg-danger/10 p-4 text-sm">
          <AlertCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
          <p>{formError}</p>
        </div>
      )}

      {/* Steps */}
      <div className="relative">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={step}
            initial={slide.initial}
            animate={slide.animate}
            exit={slide.exit}
            transition={{ duration: reduceMotion ? 0 : 0.35, ease: EASE_OUT_EXPO }}
            className="flex flex-col gap-4"
          >
            {step === 0 && (
              <>
                <Input
                  label={copy.fields.name}
                  autoComplete="name"
                  maxLength={100}
                  value={values.name}
                  error={errors.name}
                  onChange={(event) => set('name', event.target.value)}
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label={copy.fields.phone}
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    value={values.phone}
                    error={errors.phone}
                    hint={copy.fields.phoneHint}
                    onChange={(event) => set('phone', event.target.value)}
                  />
                  <Input
                    label={copy.fields.whatsapp}
                    type="tel"
                    inputMode="tel"
                    value={values.whatsapp}
                    error={errors.whatsapp}
                    onChange={(event) => set('whatsapp', event.target.value)}
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label={copy.fields.dob}
                    type="date"
                    max={today}
                    autoComplete="bday"
                    value={values.dob}
                    error={errors.dob}
                    onChange={(event) => set('dob', event.target.value)}
                  />
                  <Input
                    label={copy.fields.cnic}
                    inputMode="numeric"
                    maxLength={15}
                    value={values.cnic}
                    error={errors.cnic}
                    hint={copy.fields.cnicHint}
                    onChange={(event) => set('cnic', event.target.value)}
                  />
                </div>

                <Input
                  label={copy.fields.address}
                  autoComplete="street-address"
                  maxLength={300}
                  value={values.address}
                  error={errors.address}
                  onChange={(event) => set('address', event.target.value)}
                />

                <div className="grid gap-4 sm:grid-cols-2">
                  <Input
                    label={copy.fields.emergencyName}
                    maxLength={100}
                    value={values.emergency_contact_name}
                    error={errors.emergency_contact_name}
                    onChange={(event) => set('emergency_contact_name', event.target.value)}
                  />
                  <Input
                    label={copy.fields.emergencyPhone}
                    type="tel"
                    inputMode="tel"
                    value={values.emergency_contact_phone}
                    error={errors.emergency_contact_phone}
                    onChange={(event) => set('emergency_contact_phone', event.target.value)}
                  />
                </div>
              </>
            )}

            {step === 1 && (
              <>
                <div>
                  <p id="admission-program" className="mb-2 text-[13px] font-medium text-muted">
                    {copy.fields.program}
                  </p>
                  <div role="radiogroup" aria-labelledby="admission-program" className="grid gap-3 sm:grid-cols-2">
                    {(
                      [
                        { key: 'gym', title: copy.fields.gym, hint: copy.fields.gymHint, Icon: Dumbbell },
                        { key: 'karate', title: copy.fields.karate, hint: copy.fields.karateHint, Icon: Swords },
                      ] as const
                    )
                      .filter(({ key }) => key !== 'karate' || FEATURES.karate)
                      .map(({ key, title, hint, Icon }) => {
                      const selected = values.type === key;
                      return (
                        <button suppressHydrationWarning
                          key={key}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => chooseType(key)}
                          className={cn(
                            'flex items-center gap-4 rounded-3xl border p-4 text-start transition-colors duration-300 ease-out-expo',
                            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                            selected ? 'border-accent bg-accent text-accent-ink' : 'border-border-gray/60 bg-tile hover:border-border-gray',
                          )}
                        >
                          <span className={cn('flex size-12 shrink-0 items-center justify-center rounded-full', selected ? 'bg-near-black text-accent' : 'bg-near-black text-accent')}>
                            <Icon className="size-6" aria-hidden="true" />
                          </span>
                          <span>
                            <span className="block text-lg font-semibold">{title}</span>
                            <span className={cn('block text-sm', selected ? 'text-accent-ink/80' : 'text-muted')}>{hint}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {errors.type && (
                    <p role="alert" className="mt-2 text-sm font-medium text-danger">
                      {errors.type}
                    </p>
                  )}
                  {values.type && FEATURES.karate ? (
                    <p className="mt-2 text-sm text-muted">{values.type === 'gym' ? copy.fields.gymOnlyHint : copy.fields.karateOpenHint}</p>
                  ) : null}
                </div>

                {values.type === 'karate' && (
                  <div>
                    <p id="admission-gender" className="mb-2 text-[13px] font-medium text-muted">
                      {copy.fields.gender}
                    </p>
                    <div role="radiogroup" aria-labelledby="admission-gender" className="flex flex-wrap gap-2">
                      {GENDERS.map((gender) => (
                        <ChoiceChip key={gender} selected={values.gender === gender} onClick={() => set('gender', gender)}>
                          {GENDER_LABELS[gender]}
                        </ChoiceChip>
                      ))}
                    </div>
                    {errors.gender && (
                      <p role="alert" className="mt-2 text-sm font-medium text-danger">
                        {errors.gender}
                      </p>
                    )}
                  </div>
                )}

                {values.type === 'karate' && (
                  <Input
                    label={copy.fields.guardian}
                    maxLength={100}
                    value={values.guardian_name}
                    error={errors.guardian_name}
                    onChange={(event) => set('guardian_name', event.target.value)}
                  />
                )}

                {values.type && (
                  <div>
                    <p id="admission-package" className="mb-2 text-[13px] font-medium text-muted">
                      {copy.fields.package}
                    </p>
                    {visiblePackages.length === 0 ? (
                      <p role="status" className="rounded-2xl bg-tile px-4 py-3 text-sm text-muted">
                        {copy.fields.noPackages}
                      </p>
                    ) : (
                      <div
                        role="radiogroup"
                        aria-labelledby="admission-package"
                        className={cn('grid gap-3', visiblePackages.length > 1 && 'sm:grid-cols-2')}
                      >
                        {visiblePackages.map((pkg) => {
                          const selected = values.package_id === pkg.id;
                          const price = priceOf(pkg);
                          const hasAdmission = price.admission > 0;
                          const mutedText = selected ? 'text-accent-ink/80' : 'text-muted';
                          return (
                            <button suppressHydrationWarning
                              key={pkg.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => set('package_id', pkg.id)}
                              className={cn(
                                'flex flex-col gap-1 rounded-3xl border p-4 text-start transition-colors duration-300 ease-out-expo sm:p-5',
                                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                                selected ? 'border-accent bg-accent text-accent-ink' : 'border-border-gray/60 bg-tile hover:border-border-gray',
                              )}
                            >
                              <span className="text-sm font-semibold">{pkg.name}</span>
                              <span className="font-mono text-2xl font-semibold tabular-nums">
                                {formatPKR(hasAdmission ? price.joining : price.monthly)}
                              </span>
                              {hasAdmission ? (
                                <>
                                  <span className={cn('text-[13px]', mutedText)}>{copy.toJoin}</span>
                                  <span className="text-sm font-semibold">{copy.thenMonthly(formatPKR(price.monthly))}</span>
                                </>
                              ) : (
                                <span className={cn('text-[13px]', mutedText)}>{copy.perMonth(formatPKR(price.monthly))}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {visiblePackages.length > 0 && <p className="mt-2 text-sm text-muted">{copy.payAtGym}</p>}
                    {errors.package_id && (
                      <p role="alert" className="mt-2 text-sm font-medium text-danger">
                        {errors.package_id}
                      </p>
                    )}
                  </div>
                )}

                {values.type && batchOptions.length > 0 && (
                  <Select
                    label={copy.fields.batch}
                    options={batchOptions}
                    placeholderOption={copy.fields.batchAny}
                    value={values.batch_id}
                    error={errors.batch_id}
                    onChange={(event) => set('batch_id', event.target.value)}
                  />
                )}

                <Input
                  label={copy.fields.startDate}
                  type="date"
                  min={today}
                  max={addDays(today, MAX_START_DAYS)}
                  value={values.preferred_join_date}
                  error={errors.preferred_join_date}
                  onChange={(event) => set('preferred_join_date', event.target.value)}
                />

                <Textarea
                  label={copy.fields.medical}
                  rows={2}
                  maxLength={500}
                  value={values.medical_note}
                  error={errors.medical_note}
                  onChange={(event) => set('medical_note', event.target.value)}
                />
                <Textarea
                  label={copy.fields.notes}
                  rows={2}
                  maxLength={500}
                  value={values.notes}
                  error={errors.notes}
                  onChange={(event) => set('notes', event.target.value)}
                />
              </>
            )}

            {step === 2 && (
              <>
                <section aria-labelledby="admission-photo-title" className="rounded-3xl border border-border/40 bg-surface p-4 sm:p-5">
                  <h3 id="admission-photo-title" className="text-base font-semibold">
                    {copy.fields.photo}
                  </h3>
                  <p className="mt-1 text-sm text-muted">{copy.fields.photoHint}</p>

                  <div className="mt-4 flex flex-wrap items-center gap-4">
                    <div className="relative flex size-32 shrink-0 items-center justify-center overflow-hidden rounded-3xl bg-near-black text-muted">
                      {photoBusy ? (
                        <Loader2 className="size-6 animate-spin text-accent" aria-hidden="true" />
                      ) : photoPreview ? (
                        <SafeImage src={photoPreview} alt="Preview of your photo" fill sizes="128px" />
                      ) : (
                        <Camera className="size-8" aria-hidden="true" />
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <input suppressHydrationWarning
                        ref={fileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="sr-only"
                        tabIndex={-1}
                        aria-hidden="true"
                        onChange={(event) => void handlePhoto(event)}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        size="md"
                        arrow={false}
                        magnetic={false}
                        disabled={photoBusy}
                        icon={<ImagePlus className="size-4" aria-hidden="true" />}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        {photoPreview ? copy.fields.changePhoto : copy.fields.choosePhoto}
                      </Button>
                      {photoPreview && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="md"
                          arrow={false}
                          magnetic={false}
                          icon={<X className="size-4" aria-hidden="true" />}
                          onClick={removePhoto}
                        >
                          {copy.fields.removePhoto}
                        </Button>
                      )}
                    </div>
                  </div>
                  {errors.photo && (
                    <p role="alert" className="mt-3 text-sm font-medium text-danger">
                      {errors.photo}
                    </p>
                  )}
                </section>

                <section aria-labelledby="admission-review-title" className="rounded-3xl border border-border/40 bg-surface p-4 sm:p-5">
                  <h3 id="admission-review-title" className="text-base font-semibold">
                    {copy.review}
                  </h3>
                  <p className="mt-1 text-sm text-muted">{copy.reviewHint}</p>
                  <dl className="mt-3">
                    <ReviewRow label={copy.reviewLabels.name} value={values.name.trim() || copy.notProvided} />
                    <ReviewRow label={copy.reviewLabels.phone} value={values.phone.trim() || copy.notProvided} />
                    <ReviewRow
                      label={copy.reviewLabels.program}
                      value={values.type === 'karate' ? copy.fields.karate : values.type === 'gym' ? copy.fields.gym : copy.notProvided}
                    />
                    {values.type === 'karate' && values.gender && <ReviewRow label={copy.fields.gender} value={GENDER_LABELS[values.gender]} />}
                    {values.type === 'karate' && <ReviewRow label={copy.reviewLabels.guardian} value={values.guardian_name.trim() || copy.notProvided} />}
                    <ReviewRow
                      label={copy.reviewLabels.package}
                      value={chosenPackage ? `${chosenPackage.name} - ${reviewPrice(chosenPackage)}` : copy.notProvided}
                    />
                    <ReviewRow label={copy.reviewLabels.batch} value={chosenBatch ? chosenBatch.name : copy.fields.batchAny} />
                    <ReviewRow label={copy.reviewLabels.startDate} value={values.preferred_join_date || copy.notProvided} />
                  </dl>
                  <div className="mt-3 flex gap-2">
                    <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} onClick={() => goTo(0)}>
                      {copy.steps[0]}: {copy.edit}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" arrow={false} magnetic={false} onClick={() => goTo(1)}>
                      {copy.steps[1]}: {copy.edit}
                    </Button>
                  </div>
                </section>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {step > 0 ? (
          <Button
            type="button"
            variant="secondary"
            size="lg"
            arrow={false}
            magnetic={false}
            disabled={submitting}
            icon={<ArrowLeft className="size-4" aria-hidden="true" />}
            onClick={back}
          >
            {copy.back}
          </Button>
        ) : (
          <span />
        )}

        {step < STEP_COUNT - 1 ? (
          <Button type="submit" variant="primary" size="lg" arrow={false} magnetic={false} icon={<ArrowRight className="size-4" aria-hidden="true" />}>
            {copy.next}
          </Button>
        ) : (
          <Button type="submit" variant="primary" size="lg" arrow={false} magnetic={false} loading={submitting || photoBusy} disabled={done}>
            {submitting ? copy.sending : copy.submit}
          </Button>
        )}
      </div>
    </form>
  );
}
