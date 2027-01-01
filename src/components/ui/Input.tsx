'use client';

import {
  forwardRef,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  type RefObject,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { AlertCircle, ChevronDown, Upload } from 'lucide-react';
import { cn } from '@/lib/utils';

/* ------------------------------ Shared types ------------------------------ */

interface FieldProps {
  /** Floating label. Always required so every field has an accessible name. */
  label: string;
  /** Validation message. Turns the field red and is announced to screen readers. */
  error?: string;
  /** Helper text shown under the field while there is no error. */
  hint?: string;
  /** Icon on the left (24 px area). */
  leftIcon?: ReactNode;
  /** Small control on the right, for example a show/hide password button. */
  rightSlot?: ReactNode;
  containerClassName?: string;
}

interface AddonProps {
  /** Short text shown inside the field before the value, for example "Rs" or "+92". The label stays floated above it. */
  startAddon?: ReactNode;
  /** Short text shown inside the field after the value, for example "PKR" or "months". */
  endAddon?: ReactNode;
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>, FieldProps, AddonProps {}
export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, Omit<FieldProps, 'rightSlot'> {}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'>, Omit<FieldProps, 'rightSlot'> {
  options?: readonly SelectOption[];
  /** Shown as the first, unselectable option while nothing is chosen (value ""). */
  placeholderOption?: string;
}

export interface FileInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'type' | 'value' | 'defaultValue'>,
    Omit<FieldProps, 'rightSlot' | 'leftIcon'> {
  /** Shows a small thumbnail when an image is chosen. Default true. */
  preview?: boolean;
  /** Text of the browse chip. */
  browseLabel?: string;
  /** Text shown while no file is chosen. */
  emptyLabel?: string;
}

/* ------------------------------ Shared pieces ------------------------------ */

/** Input types the browser always renders with text inside, so the label must stay floated. */
const ALWAYS_FLOATED_TYPES: readonly string[] = ['date', 'time', 'datetime-local', 'month', 'week'];

const controlStyles = cn(
  'peer w-full rounded-input border bg-tile text-white',
  'placeholder:text-transparent focus:placeholder:text-muted-gray',
  'transition-[border-color,box-shadow] duration-300 ease-out-expo',
  // Focus ring: lime border plus a soft lime halo (the border alone is easy to miss on a dark tile).
  'focus:border-accent focus:outline-none focus:shadow-[0_0_0_3px_rgb(255_31_61/0.22)]',
  'disabled:cursor-not-allowed disabled:opacity-60',
  // Read-only fields look settled: flatter surface, no halo, normal cursor.
  'read-only:cursor-default read-only:bg-surface read-only:text-white/80 read-only:shadow-none read-only:focus:border-border-gray/60',
);

const borderStyles = (hasError: boolean): string =>
  hasError
    ? 'border-[#FF4D4D] focus:border-[#FF4D4D] focus:shadow-[0_0_0_3px_rgb(255_77_77/0.22)]'
    : 'border-border-gray/60 hover:border-border-gray';

/** Space between a field edge and its text (px), and between an addon and the value. */
const FIELD_PADDING_PX = 16;
const ICON_PADDING_PX = 44;
const ADDON_GAP_PX = 6;

/** Measures an inline addon so the input text can start right after it, whatever its width. */
function useAddonWidth(active: boolean): { ref: RefObject<HTMLSpanElement | null>; width: number } {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [width, setWidth] = useState<number>(0);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    const measure = (): void => setWidth(node.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [active]);

  return { ref, width: active ? width : 0 };
}

function useFieldIds(providedId: string | undefined, error?: string, hint?: string) {
  const generated = useId();
  const id = providedId ?? generated;
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = error ? errorId : hint ? hintId : undefined;
  return { id, errorId, hintId, describedBy };
}

function FieldMessage({
  error,
  hint,
  errorId,
  hintId,
}: {
  error?: string;
  hint?: string;
  errorId: string;
  hintId: string;
}) {
  if (error) {
    return (
      <p id={errorId} role="alert" className="mt-1.5 flex items-start gap-1.5 px-1 text-sm text-danger">
        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{error}</span>
      </p>
    );
  }
  if (hint) {
    return (
      <p id={hintId} className="mt-1.5 px-1 text-[13px] leading-snug text-muted">
        {hint}
      </p>
    );
  }
  return null;
}

/**
 * Label that sits inside the field and floats up when the field is focused or filled.
 * It reads the state of the control through the `peer` class, so it works for uncontrolled
 * fields and react-hook-form without any JavaScript state. Only transform is animated.
 */
function FloatingLabel({
  htmlFor,
  children,
  required,
  hasLeftIcon,
  alwaysFloated,
}: {
  htmlFor: string;
  children: ReactNode;
  required?: boolean;
  hasLeftIcon?: boolean;
  alwaysFloated?: boolean;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className={cn(
        'pointer-events-none absolute top-0 z-10 max-w-[calc(100%-3rem)] origin-top-left truncate text-base leading-6 text-muted-gray',
        'transition-transform duration-300 ease-out-expo',
        hasLeftIcon ? 'start-11' : 'start-4',
        alwaysFloated
          ? 'translate-y-2 scale-75 peer-focus:text-accent'
          : 'translate-y-2 scale-75 peer-placeholder-shown:translate-y-4 peer-placeholder-shown:scale-100 peer-focus:translate-y-2 peer-focus:scale-75 peer-focus:text-accent',
      )}
    >
      {children}
      {required && (
        <span aria-hidden="true" className="ms-0.5 text-accent">
          *
        </span>
      )}
    </label>
  );
}

function LeftIcon({ children, top }: { children: ReactNode; top?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute start-4 z-10 flex text-muted-gray transition-colors duration-300 peer-focus:text-accent [&>svg]:size-5',
        top ? 'top-4' : 'top-1/2 -translate-y-1/2',
      )}
    >
      {children}
    </span>
  );
}

/* ------------------------------ Input ------------------------------ */

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    label,
    error,
    hint,
    leftIcon,
    rightSlot,
    startAddon,
    endAddon,
    containerClassName,
    className,
    style,
    id,
    type = 'text',
    placeholder,
    required,
    ...rest
  },
  ref,
) {
  const ids = useFieldIds(id, error, hint);
  // With a start addon the label stays floated, otherwise it would sit on top of the "Rs".
  const alwaysFloated = ALWAYS_FLOATED_TYPES.includes(type) || Boolean(startAddon);
  const start = useAddonWidth(Boolean(startAddon));
  const end = useAddonWidth(Boolean(endAddon));
  const startOffset = leftIcon ? ICON_PADDING_PX : FIELD_PADDING_PX;
  const endOffset = rightSlot ? 48 : FIELD_PADDING_PX;

  const addonPadding: CSSProperties = {
    ...(startAddon ? { paddingInlineStart: startOffset + start.width + ADDON_GAP_PX } : null),
    ...(endAddon ? { paddingInlineEnd: endOffset + end.width + ADDON_GAP_PX } : null),
  };

  return (
    <div className={cn('w-full', containerClassName)}>
      <div className="relative">
        <input
          suppressHydrationWarning
          {...rest}
          ref={ref}
          id={ids.id}
          type={type}
          required={required}
          placeholder={placeholder ?? ' '}
          aria-invalid={error ? true : undefined}
          aria-describedby={ids.describedBy}
          style={{ ...addonPadding, ...style }}
          className={cn(
            controlStyles,
            borderStyles(Boolean(error)),
            'h-14 pb-2 pt-6 text-base leading-6',
            leftIcon ? 'ps-11' : 'ps-4',
            rightSlot ? 'pe-12' : 'pe-4',
            className,
          )}
        />
        <FloatingLabel htmlFor={ids.id} required={required} hasLeftIcon={Boolean(leftIcon)} alwaysFloated={alwaysFloated}>
          {label}
        </FloatingLabel>
        {leftIcon && <LeftIcon>{leftIcon}</LeftIcon>}
        {startAddon && (
          <span
            ref={start.ref}
            style={{ insetInlineStart: startOffset }}
            className="pointer-events-none absolute bottom-2 z-10 whitespace-nowrap text-base leading-6 text-muted-gray"
          >
            {startAddon}
          </span>
        )}
        {endAddon && (
          <span
            ref={end.ref}
            style={{ insetInlineEnd: endOffset }}
            className="pointer-events-none absolute bottom-2 z-10 whitespace-nowrap text-base leading-6 text-muted-gray"
          >
            {endAddon}
          </span>
        )}
        {rightSlot && <div className="absolute end-2 top-1/2 z-10 flex -translate-y-1/2 items-center">{rightSlot}</div>}
      </div>
      <FieldMessage error={error} hint={hint} errorId={ids.errorId} hintId={ids.hintId} />
    </div>
  );
});

/* ------------------------------ Textarea ------------------------------ */

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, hint, leftIcon, containerClassName, className, id, placeholder, required, rows = 4, ...rest },
  ref,
) {
  const ids = useFieldIds(id, error, hint);

  return (
    <div className={cn('w-full', containerClassName)}>
      <div className="relative">
        <textarea
          suppressHydrationWarning
          {...rest}
          ref={ref}
          id={ids.id}
          rows={rows}
          required={required}
          placeholder={placeholder ?? ' '}
          aria-invalid={error ? true : undefined}
          aria-describedby={ids.describedBy}
          className={cn(
            controlStyles,
            borderStyles(Boolean(error)),
            'min-h-28 resize-y pb-3 pt-7 text-base leading-6',
            leftIcon ? 'ps-11' : 'ps-4',
            'pe-4',
            className,
          )}
        />
        <FloatingLabel htmlFor={ids.id} required={required} hasLeftIcon={Boolean(leftIcon)}>
          {label}
        </FloatingLabel>
        {leftIcon && <LeftIcon top>{leftIcon}</LeftIcon>}
      </div>
      <FieldMessage error={error} hint={hint} errorId={ids.errorId} hintId={ids.hintId} />
    </div>
  );
});

/* ------------------------------ Select ------------------------------ */

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, error, hint, leftIcon, containerClassName, className, id, required, options, placeholderOption, children, ...rest },
  ref,
) {
  const ids = useFieldIds(id, error, hint);

  return (
    <div className={cn('w-full', containerClassName)}>
      <div className="relative">
        <select
          suppressHydrationWarning
          {...rest}
          ref={ref}
          id={ids.id}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={ids.describedBy}
          className={cn(
            controlStyles,
            borderStyles(Boolean(error)),
            'h-14 cursor-pointer appearance-none pb-2 pt-6 text-base leading-6',
            '[&_option]:bg-dark-gray [&_option]:text-white',
            leftIcon ? 'ps-11' : 'ps-4',
            'pe-11',
            className,
          )}
        >
          {placeholderOption !== undefined && (
            <option value="" disabled hidden>
              {placeholderOption}
            </option>
          )}
          {options?.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
          {children}
        </select>
        <FloatingLabel htmlFor={ids.id} required={required} hasLeftIcon={Boolean(leftIcon)} alwaysFloated>
          {label}
        </FloatingLabel>
        {leftIcon && <LeftIcon>{leftIcon}</LeftIcon>}
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute end-4 top-1/2 size-5 -translate-y-1/2 text-muted-gray transition-colors duration-300 peer-focus:text-accent"
        />
      </div>
      <FieldMessage error={error} hint={hint} errorId={ids.errorId} hintId={ids.hintId} />
    </div>
  );
});

/* ------------------------------ FileInput ------------------------------ */

export const FileInput = forwardRef<HTMLInputElement, FileInputProps>(function FileInput(
  {
    label,
    error,
    hint,
    containerClassName,
    className,
    id,
    accept,
    onChange,
    preview = true,
    browseLabel = 'Browse',
    emptyLabel = 'No file chosen',
    disabled,
    required,
    ...rest
  },
  ref,
) {
  const ids = useFieldIds(id, error, hint);
  const nameId = `${ids.id}-name`;
  const [fileName, setFileName] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  // Release the temporary image URL when it is replaced or the component unmounts.
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0] ?? null;
    setFileName(file ? file.name : null);
    setPreviewUrl(preview && file && file.type.startsWith('image/') ? URL.createObjectURL(file) : null);
    onChange?.(event);
  };

  const describedBy = [nameId, ids.describedBy].filter(Boolean).join(' ');

  return (
    <div className={cn('w-full', containerClassName)}>
      <div className="relative">
        <input
          suppressHydrationWarning
          {...rest}
          ref={ref}
          id={ids.id}
          type="file"
          accept={accept}
          disabled={disabled}
          required={required}
          onChange={handleChange}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="peer sr-only"
        />
        <label
          htmlFor={ids.id}
          className={cn(
            'flex h-14 cursor-pointer items-center gap-3 rounded-input border bg-tile pe-2 ps-4 text-white',
            'transition-[border-color,box-shadow] duration-300 ease-out-expo',
            'peer-focus-visible:border-accent peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent',
            'peer-disabled:cursor-not-allowed peer-disabled:opacity-60',
            borderStyles(Boolean(error)),
            className,
          )}
        >
          <span className="relative min-w-0 flex-1 self-stretch">
            <span className="absolute start-0 top-2 origin-top-left scale-75 text-base leading-6 text-muted-gray">
              {label}
              {required && (
                <span aria-hidden="true" className="ms-0.5 text-accent">
                  *
                </span>
              )}
            </span>
            <span id={nameId} className="absolute inset-x-0 bottom-2 truncate text-base leading-6">
              {fileName ?? <span className="text-muted-gray">{emptyLabel}</span>}
            </span>
          </span>
          {previewUrl && (
            <span
              role="img"
              aria-label="Selected image preview"
              className="size-10 shrink-0 rounded-lg bg-cover bg-center"
              style={{ backgroundImage: `url("${previewUrl}")` }}
            />
          )}
          <span
            aria-hidden="true"
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-dark-gray px-3.5 text-sm font-semibold text-white ring-1 ring-border-gray/60"
          >
            <Upload className="size-4" />
            {browseLabel}
          </span>
        </label>
      </div>
      <FieldMessage error={error} hint={hint} errorId={ids.errorId} hintId={ids.hintId} />
    </div>
  );
});
