'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'framer-motion';
import { AlertTriangle, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { t } from '@/constants/translations';

/* ------------------------------ Types ------------------------------ */

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | 'full';
/** modal = centered dialog (bottom sheet on phones). drawer = side panel that slides in from the end edge. */
export type ModalVariant = 'modal' | 'drawer';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  /** Required: it names the dialog for screen readers. */
  title: string;
  /** Small outlined pill above the title, like the section labels on the website (e.g. "Fees"). */
  label?: string;
  description?: string;
  children?: ReactNode;
  /** Sticky bar at the bottom, usually the action buttons. */
  footer?: ReactNode;
  size?: ModalSize;
  variant?: ModalVariant;
  /** Close when the backdrop is clicked. Default true. */
  closeOnBackdrop?: boolean;
  /** Close on Escape. Default true. */
  closeOnEscape?: boolean;
  /** Hides the X button. Combine with closeOnBackdrop/closeOnEscape false for a blocking dialog. */
  hideCloseButton?: boolean;
  /** Element to focus on open. Defaults to the first focusable element in the panel. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
}

/* ------------------------------ Constants ------------------------------ */

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
  full: 'sm:max-w-[min(96vw,80rem)]',
};

const DRAWER_SIZE_CLASSES: Record<ModalSize, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-xl',
  xl: 'sm:max-w-3xl',
  full: 'sm:max-w-[min(96vw,64rem)]',
};

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/* ------------------------------ Helpers ------------------------------ */

const SM_QUERY = '(min-width: 640px)';

function subscribeSmUp(onChange: () => void): () => void {
  const list = window.matchMedia(SM_QUERY);
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

/** True at the Tailwind `sm` breakpoint and above. Phones get a bottom sheet. */
function useIsSmUp(): boolean {
  return useSyncExternalStore(
    subscribeSmUp,
    () => window.matchMedia(SM_QUERY).matches,
    () => true,
  );
}

/** Same hydration-safe check used to avoid portal mismatches: false on the server, true once mounted. */
function useMounted(): boolean {
  return useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
}

function getFocusable(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) => !element.hasAttribute('aria-hidden') && element.offsetParent !== null,
  );
}

/** Counts open dialogs so body scroll is only restored when the last one closes. */
let scrollLocks = 0;
let savedOverflow = '';
let savedPaddingEnd = '';

function lockBodyScroll(): () => void {
  const body = document.body;
  if (scrollLocks === 0) {
    savedOverflow = body.style.overflow;
    savedPaddingEnd = body.style.paddingInlineEnd;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    body.style.overflow = 'hidden';
    if (scrollbar > 0) body.style.paddingInlineEnd = `${scrollbar}px`;
  }
  scrollLocks += 1;
  return () => {
    scrollLocks -= 1;
    if (scrollLocks === 0) {
      body.style.overflow = savedOverflow;
      body.style.paddingInlineEnd = savedPaddingEnd;
    }
  };
}

/* ------------------------------ Modal ------------------------------ */

/**
 * Accessible dialog. Focus is trapped inside, Escape closes, the page behind is blurred and cannot scroll,
 * and focus returns to the element that opened it. Centered with scale on desktop, bottom sheet on phones,
 * or a side drawer with variant="drawer".
 */
export function Modal({
  open,
  onClose,
  title,
  label,
  description,
  children,
  footer,
  size = 'md',
  variant = 'modal',
  closeOnBackdrop = true,
  closeOnEscape = true,
  hideCloseButton = false,
  initialFocusRef,
  className,
}: ModalProps) {
  const reduceMotion = useReducedMotion();
  const mounted = useMounted();
  const isSmUp = useIsSmUp();
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const pointerStartedOnBackdrop = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Remember what had focus, lock scroll, move focus into the dialog, and put everything back on close.
  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlock = lockBodyScroll();

    const frame = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      const target = initialFocusRef?.current ?? getFocusable(panel).find((el) => el.dataset.modalClose === undefined) ?? panel;
      target?.focus({ preventScroll: true });
    });

    return () => {
      window.cancelAnimationFrame(frame);
      unlock();
      const previous = returnFocusRef.current;
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [open, initialFocusRef]);

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>): void => {
      if (event.key === 'Escape' && closeOnEscape) {
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const panel = panelRef.current;
      const items = getFocusable(panel);
      if (!panel || items.length === 0) {
        event.preventDefault();
        panel?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first?.focus();
      }
    },
    [closeOnEscape],
  );

  // A drag that starts inside the panel (selecting text) and ends on the backdrop must not close the dialog.
  const handleBackdropPointerDown = (event: ReactMouseEvent<HTMLDivElement>): void => {
    pointerStartedOnBackdrop.current = event.target === event.currentTarget;
  };
  const handleBackdropClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (closeOnBackdrop && pointerStartedOnBackdrop.current && event.target === event.currentTarget) onClose();
    pointerStartedOnBackdrop.current = false;
  };

  if (!mounted) return null;

  const isDrawer = variant === 'drawer';
  const sheet = !isSmUp && !isDrawer;
  const panelVariants: Variants = reduceMotion
    ? { hidden: { opacity: 0 }, visible: { opacity: 1 }, exit: { opacity: 0 } }
    : isDrawer
      ? {
          hidden: { opacity: 0.6, x: '100%' },
          visible: { opacity: 1, x: 0 },
          exit: { opacity: 0.6, x: '100%' },
        }
      : sheet
        ? { hidden: { opacity: 1, y: '100%' }, visible: { opacity: 1, y: 0 }, exit: { opacity: 1, y: '100%' } }
        : {
            hidden: { opacity: 0, scale: 0.94, y: 12 },
            visible: { opacity: 1, scale: 1, y: 0 },
            exit: { opacity: 0, scale: 0.97, y: 8 },
          };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="gymora-modal"
          className={cn(
            'fixed inset-0 z-50 flex',
            isDrawer ? 'items-stretch justify-end' : 'items-end justify-center sm:items-center sm:p-6',
            // Side padding so a drawer or sheet never touches a notch in landscape.
            'pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]',
          )}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.3, ease: EASE_OUT_EXPO }}
          onMouseDown={handleBackdropPointerDown}
          onClick={handleBackdropClick}
          onKeyDown={handleKeyDown}
        >
          {/* Backdrop */}
          <div className="pointer-events-none absolute inset-0 bg-near-black/75 backdrop-blur-xl" aria-hidden="true" />

          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={description ? descriptionId : undefined}
            tabIndex={-1}
            variants={panelVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            transition={{ duration: reduceMotion ? 0 : isDrawer ? 0.5 : 0.4, ease: EASE_OUT_EXPO }}
            className={cn(
              // Always a dark container (like the reference's bento panels), also inside the light theme.
              'surface-dark relative flex w-full flex-col overflow-hidden border border-white/10 bg-soft-black text-text shadow-[0_32px_96px_-24px_rgba(0,0,0,0.9)] outline-none',
              isDrawer
                ? cn('h-full rounded-s-container border-e-0', DRAWER_SIZE_CLASSES[size])
                : cn('max-h-[92dvh] rounded-t-container sm:max-h-[88dvh] sm:rounded-container', SIZE_CLASSES[size]),
              className,
            )}
          >
            {/* Soft lime glow in the corner: the only decoration */}
            <div
              className="pointer-events-none absolute -end-24 -top-24 size-64 rounded-full bg-accent/10 blur-3xl"
              aria-hidden="true"
            />

            {/* Grab handle hint on the phone bottom sheet */}
            {sheet && <div className="relative mx-auto mt-3 h-1.5 w-12 shrink-0 rounded-full bg-white/25" aria-hidden="true" />}

            <header className="relative flex shrink-0 items-start justify-between gap-4 px-6 pb-3 pt-6 sm:px-9 sm:pt-9">
              <div className="min-w-0">
                {label && <span className="pill-label mb-4 text-white/80">{label}</span>}
                <h2 id={titleId} className="text-balance text-2xl font-semibold leading-[1.05] tracking-display text-text sm:text-[2rem]">
                  {title}
                </h2>
                {description && (
                  <p id={descriptionId} className="mt-2.5 max-w-prose text-[15px] leading-relaxed text-muted">
                    {description}
                  </p>
                )}
              </div>
              {!hideCloseButton && (
                <button suppressHydrationWarning
                  type="button"
                  data-modal-close=""
                  onClick={onClose}
                  aria-label={t('actions.close')}
                  className="flex size-11 shrink-0 items-center justify-center rounded-full border border-white/25 text-text transition-[background-color,border-color,transform] duration-300 ease-out-expo hover:rotate-90 hover:border-accent hover:bg-white/10"
                >
                  <X className="size-5" aria-hidden="true" />
                </button>
              )}
            </header>

            <div
              className={cn(
                'relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4 sm:px-9',
                // Without a footer the content is the last thing on a phone: keep it clear of the home indicator.
                !footer && 'pb-[max(1.5rem,env(safe-area-inset-bottom))]',
              )}
              data-lenis-prevent
            >
              {children}
            </div>

            {footer && (
              <footer className="relative flex shrink-0 flex-col-reverse gap-3 border-t border-white/10 px-6 py-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-end sm:px-9">
                {footer}
              </footer>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/* ------------------------------ Confirm dialog ------------------------------ */

export interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button and warning icon, for delete / reject / deactivate. */
  destructive?: boolean;
  /** Shows a spinner on the confirm button and blocks closing. */
  loading?: boolean;
  children?: ReactNode;
}

/** Small yes/no dialog built on Modal, for approve / reject / delete confirmations. */
export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = false,
  loading = false,
  children,
}: ConfirmModalProps) {
  const cancelRef = useRef<HTMLButtonElement | HTMLAnchorElement | null>(null);

  const close = (): void => {
    if (!loading) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      description={description}
      size="sm"
      closeOnBackdrop={!loading}
      closeOnEscape={!loading}
      hideCloseButton={loading}
      initialFocusRef={cancelRef}
      footer={
        <>
          <Button
            ref={cancelRef}
            variant="secondary"
            fullWidth
            className="sm:w-auto"
            disabled={loading}
            onClick={close}
          >
            {cancelLabel ?? t('actions.cancel')}
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            arrow={false}
            fullWidth
            className="sm:w-auto"
            loading={loading}
            onClick={() => void onConfirm()}
          >
            {confirmLabel ?? t('actions.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex items-start gap-4 py-2">
        {destructive && (
          <span className="flex size-12 shrink-0 items-center justify-center rounded-3xl bg-tile text-danger" aria-hidden="true">
            <AlertTriangle className="size-5" />
          </span>
        )}
        {children && <div className="min-w-0 flex-1 text-sm text-muted">{children}</div>}
      </div>
    </Modal>
  );
}
