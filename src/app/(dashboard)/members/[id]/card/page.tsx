'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FlipHorizontal2,
  MessageCircle,
  Printer,
  RefreshCw,
  UserRoundX,
} from 'lucide-react';
import { toast } from 'sonner';
import { buildMemberCardDocument, downloadPdf, renderNameImage, renderPdfBlob } from '@/lib/pdf';
import {
  CARD_HEIGHT_MM,
  CARD_WIDTH_MM,
  CARD_DESIGN_HEIGHT,
  CARD_DESIGN_WIDTH,
  GymCard,
  ScaledCard,
  resolveCardAccent,
  type CardSide,
} from '@/components/cards/GymCard';
import { KarateCard, type CardBeltExam } from '@/components/cards/KarateCard';
import { Badge, memberStatusVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { MEMBER_STATUS_LABELS, MEMBER_TYPE_LABELS } from '@/constants/config';
import { t } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { build12MonthGrid } from '@/lib/fees';
import { buildQrPayload, generateQrDataUrl } from '@/lib/qr';
import { createClient } from '@/lib/supabase/client';
import { buildWhatsAppLink, cn, formatDate, getKarachiParts, slugify } from '@/lib/utils';
import type { FeeRow } from '@/types/fee';
import type { MemberWithRelations } from '@/types/member';

/* ------------------------------ Constants and types ------------------------------ */

const MEMBER_COLUMNS =
  'id, gym_id, roll_no, type, name, guardian_name, phone, whatsapp, cnic, address, dob, gender, emergency_contact_name, emergency_contact_phone, medical_note, photo_url, package_id, batch_id, belt, join_date, expiry_date, status, last_attendance_date, inactive_since, inactive_reason, auto_inactive_exempt, notes, created_at, updated_at';
const MEMBER_SELECT = `${MEMBER_COLUMNS}, package:packages(*), batch:batches(*)`;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Id of the element that holds the printable card pair. The print stylesheet shows only this element. */
const PRINT_HOST_ID = 'gymora-card-print';

const MIN_PREVIEW_SCALE = 0.5;
const MAX_PREVIEW_SCALE = 1.45;
const INITIAL_PREVIEW_SCALE = 0.8;

/*
 * Print stylesheet. The page is printed at exactly 85.6 x 54 mm, front on page 1 and back on page 2.
 * Everything in the app except the print host is hidden while printing.
 */
const PRINT_CSS = `
#${PRINT_HOST_ID} { display: none; }
@media print {
  @page { size: ${CARD_WIDTH_MM}mm ${CARD_HEIGHT_MM}mm; margin: 0; }
  html, body { margin: 0 !important; padding: 0 !important; background: #ffffff !important; height: auto !important; }
  body > *:not(#${PRINT_HOST_ID}) { display: none !important; }
  #${PRINT_HOST_ID} { display: block !important; }
  #${PRINT_HOST_ID}, #${PRINT_HOST_ID} * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  #${PRINT_HOST_ID} .card-sheet { width: 85.6mm; height: 53.9mm; overflow: hidden; break-after: page; page-break-after: always; }
  #${PRINT_HOST_ID} .card-sheet:last-child { break-after: auto; page-break-after: auto; }
}
`;

interface CardData {
  member: MemberWithRelations;
  fees: FeeRow[];
  exams: CardBeltExam[];
  coachName: string | null;
}

type LoadState = { kind: 'loading' } | { kind: 'ready'; data: CardData } | { kind: 'missing' } | { kind: 'error' };

interface PageCopy {
  flip: string;
  feeYear: string;
  previousYear: string;
  nextYear: string;
  blankBoxes: string;
  blankBoxesHint: string;
  sizeNote: string;
  printTip: string;
  pdfTip: string;
  sendTitle: string;
  noWhatsapp: string;
  preparing: string;
  qrFailed: string;
  notFoundTitle: string;
  notFoundBody: string;
  inactiveNote: string;
  actionsTitle: string;
  previewTitle: string;
  whatsappMessage: (input: { name: string; gym: string; rollNo: string; validTill: string | null }) => string;
}

const COPY: PageCopy = {
  flip: 'Flip card',
  feeYear: 'Fees year',
  previousYear: 'Previous year',
  nextYear: 'Next year',
  blankBoxes: 'Blank fee boxes',
  blankBoxesHint: 'Print empty boxes on the back, so months can be stamped by hand.',
  sizeNote: '88.9 \u00D7 50.8 mm (the size of the card design). Front and back print on two pages.',
  printTip: 'In the print window choose Margins: None, Scale: 100%, and turn off Headers and footers.',
  pdfTip: 'In the print window choose \u201CSave as PDF\u201D as the printer.',
  sendTitle: 'Send to member',
  noWhatsapp: 'This member has no valid WhatsApp or phone number.',
  preparing: 'Preparing the QR code...',
  qrFailed: 'The QR code could not be created. Refresh the page and try again.',
  notFoundTitle: 'Member not found',
  notFoundBody: 'This member does not exist, or it belongs to another gym.',
  inactiveNote: 'This member is not active. The gate scanner rejects the card until the member is reactivated.',
  actionsTitle: 'Print and share',
  previewTitle: 'Card preview',
  whatsappMessage: ({ name, gym, rollNo, validTill }) =>
    [
      `Assalam o Alaikum ${name},`,
      `your ${gym} membership card is ready.`,
      `Roll no: ${rollNo}`,
      validTill ? `Valid till: ${validTill}` : '',
      'Please show the QR code on your card at the gate for attendance.',
    ]
      .filter(Boolean)
      .join('\n'),
};

/* ------------------------------ Small building blocks ------------------------------ */

function currentKarachiYear(): number {
  return getKarachiParts(new Date())?.year ?? new Date().getFullYear();
}

function PageSkeleton() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-live="polite" aria-label="Loading the card">
      <div className="skeleton h-20" />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="skeleton h-96" />
        <div className="skeleton h-96" />
      </div>
    </div>
  );
}

function StatePanel({ icon, title, body, children }: { icon: ReactNode; title: string; body: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
      <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-tile text-accent [&>svg]:size-7">
        {icon}
      </span>
      <div className="max-w-md">
        <h1 className="text-xl font-semibold tracking-display">{title}</h1>
        <p className="mt-2 text-sm text-muted">{body}</p>
      </div>
      {children}
    </div>
  );
}

/** Renders its children into a host element on <body>, so the print stylesheet can show only the cards. */
function PrintHost({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const element = document.createElement('div');
    element.id = PRINT_HOST_ID;
    document.body.appendChild(element);
    setHost(element);
    return () => {
      element.remove();
      setHost(null);
    };
  }, []);

  return host ? createPortal(children, host) : null;
}

/** Scale that fits the card into the width of the preview panel. `active` is true once the panel is on screen. */
function useFitScale(active: boolean): { ref: RefObject<HTMLDivElement | null>; scale: number } {
  const ref = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState<number>(INITIAL_PREVIEW_SCALE);

  useEffect(() => {
    const element = ref.current;
    if (!active || !element) return;

    const measure = (): void => {
      const next = element.clientWidth / CARD_DESIGN_WIDTH;
      if (next > 0) setScale(Math.min(MAX_PREVIEW_SCALE, Math.max(MIN_PREVIEW_SCALE, next)));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);

  return { ref, scale };
}

/* ------------------------------ Page ------------------------------ */

export default function MemberCardPage() {
  const copy = COPY;
  const params = useParams<{ id: string }>();
  const memberId = params.id;
  const { profile, gym, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const reducedMotion = useReducedMotion();

  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [side, setSide] = useState<CardSide>('front');
  const [year, setYear] = useState<number>(currentKarachiYear);
  const [showFeeStatus, setShowFeeStatus] = useState<boolean>(true);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrFailed, setQrFailed] = useState<boolean>(false);
  const [pdfBusy, setPdfBusy] = useState<boolean>(false);

  const load = useCallback(async (): Promise<void> => {
    if (!gymId) return;
    if (!UUID_PATTERN.test(memberId)) {
      setState({ kind: 'missing' });
      return;
    }
    setState({ kind: 'loading' });

    const supabase = createClient();
    const memberResult = await supabase
      .from('members')
      .select(MEMBER_SELECT)
      .eq('id', memberId)
      .eq('gym_id', gymId)
      .maybeSingle();

    if (memberResult.error) {
      setState({ kind: 'error' });
      return;
    }
    if (!memberResult.data) {
      setState({ kind: 'missing' });
      return;
    }
    const member = memberResult.data as unknown as MemberWithRelations;
    const coachId = member.batch?.coach_id ?? null;

    const [feesResult, examsResult, coachResult] = await Promise.all([
      supabase.from('fees').select('*').eq('member_id', memberId).eq('gym_id', gymId).order('year').order('month'),
      member.type === 'karate'
        ? supabase
            .from('belt_exams')
            .select('id, from_belt, to_belt, date, result')
            .eq('member_id', memberId)
            .eq('gym_id', gymId)
            .order('date', { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      coachId
        ? supabase.from('profiles').select('full_name').eq('id', coachId).eq('gym_id', gymId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (feesResult.error || examsResult.error) {
      setState({ kind: 'error' });
      return;
    }

    // The coach name is a nice extra: if it cannot be read the card is still printed, with a dash.
    const coachName =
      coachResult.error || !coachResult.data ? null : ((coachResult.data as { full_name: string | null }).full_name ?? null);

    setState({
      kind: 'ready',
      data: {
        member,
        fees: (feesResult.data ?? []) as FeeRow[],
        exams: (examsResult.data ?? []) as CardBeltExam[],
        coachName,
      },
    });
  }, [gymId, memberId]);

  useEffect(() => {
    void load();
  }, [load]);

  const data = state.kind === 'ready' ? state.data : null;
  const member = data?.member ?? null;
  const { ref: panelRef, scale } = useFitScale(!authLoading && data !== null && gym !== null);
  const gymSlug = gym?.slug ?? null;
  const rollNo = member?.roll_no ?? null;

  // The QR holds GYMORA:<gym slug>:<roll no>, the same text the gate scanner reads.
  useEffect(() => {
    if (!gymSlug || !rollNo) return;
    let cancelled = false;
    setQrFailed(false);

    generateQrDataUrl(buildQrPayload(gymSlug, rollNo), { size: 512, margin: 1 })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [gymSlug, rollNo]);

  const fees = data?.fees;
  const joinYear = member ? Number(member.join_date.slice(0, 4)) || currentKarachiYear() : currentKarachiYear();
  const firstFeeYear = fees && fees.length > 0 ? Math.min(...fees.map((fee) => fee.year)) : currentKarachiYear();
  const minYear = Math.min(joinYear, firstFeeYear, currentKarachiYear());
  const maxYear = currentKarachiYear() + 1;

  const feeGrid = useMemo(() => build12MonthGrid(fees ?? [], year), [fees, year]);

  const fileName = member ? `${member.roll_no}-${slugify(member.name) || 'member'}-card` : 'member-card';

  /** Opens the print window. For a PDF the browser's "Save as PDF" printer is used, at the same exact card size. */
  const runPrint = (asPdf: boolean): void => {
    if (!qrDataUrl) return;
    const previousTitle = document.title;
    const restoreTitle = (): void => {
      document.title = previousTitle;
      window.removeEventListener('afterprint', restoreTitle);
    };
    // The browser proposes the page title as the PDF file name.
    document.title = fileName;
    window.addEventListener('afterprint', restoreTitle);
    if (asPdf) toast.message(copy.pdfTip);
    // One frame lets the print sheet finish painting before the dialog opens.
    window.requestAnimationFrame(() => window.print());
  };

  /** The real PDF file of the card (front + back), built in the browser. */
  const buildCardPdf = (options: { includeImages?: boolean }) =>
    buildMemberCardDocument(
      { gym: gym!, member: data!.member, qrDataUrl, feeGrid, showFeeStatus, coachName: data!.coachName ?? null, nameImage: renderNameImage(data!.member.name) },
      options,
    );

  const savePdf = async (): Promise<void> => {
    if (!qrDataUrl || !data || !gym) return;
    setPdfBusy(true);
    try {
      await downloadPdf(buildCardPdf, fileName);
    } catch {
      toast.error('The PDF could not be made. Try again.');
    } finally {
      setPdfBusy(false);
    }
  };

  /**
   * Sends the card PDF on WhatsApp. On a phone the share sheet carries the PDF itself; where the browser cannot
   * share files (most computers) the PDF is saved and WhatsApp opens, so it can be attached in the chat.
   */
  const sharePdf = async (message: string, link: string | null): Promise<void> => {
    if (!qrDataUrl || !data || !gym) return;
    setPdfBusy(true);
    try {
      let blob: Blob;
      try {
        blob = await renderPdfBlob(buildCardPdf({ includeImages: true }));
      } catch {
        blob = await renderPdfBlob(buildCardPdf({ includeImages: false }));
      }
      const file = new File([blob], `${fileName}.pdf`, { type: 'application/pdf' });
      const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
      if (nav.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: message, title: fileName });
        return;
      }
      await downloadPdf(buildCardPdf, fileName);
      toast.message('The PDF is saved. Attach it in the WhatsApp chat.');
      if (link) window.open(link, '_blank', 'noopener,noreferrer');
    } catch (error) {
      // The member closing the share sheet is not an error.
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        toast.error('The PDF could not be sent. Try again.');
      }
    } finally {
      setPdfBusy(false);
    }
  };

  const backLink = (
    <Link
      href={member ? `/members/${member.id}` : '/members'}
      className="inline-flex w-fit items-center gap-2 rounded-full text-sm text-muted transition-colors hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      {member ? t('members.profile') : t('members.title')}
    </Link>
  );

  if (authLoading || state.kind === 'loading') {
    return (
      <div className="flex flex-col gap-5">
        {backLink}
        <PageSkeleton />
      </div>
    );
  }

  if (state.kind === 'missing') {
    return (
      <div className="flex flex-col gap-5">
        {backLink}
        <StatePanel icon={<UserRoundX />} title={copy.notFoundTitle} body={copy.notFoundBody}>
          <Button href="/members" variant="secondary" size="md" arrow={false} magnetic={false}>
            {t('members.title')}
          </Button>
        </StatePanel>
      </div>
    );
  }

  if (state.kind === 'error' || !data || !member || !gym) {
    return (
      <div className="flex flex-col gap-5">
        {backLink}
        <StatePanel icon={<RefreshCw />} title={t('states.error')} body={t('states.errorHint')}>
          <Button type="button" variant="primary" size="md" onClick={() => void load()}>
            {t('actions.retry')}
          </Button>
        </StatePanel>
      </div>
    );
  }

  const { accent } = resolveCardAccent(gym);
  const cardWidth = CARD_DESIGN_WIDTH * scale;
  const cardHeight = CARD_DESIGN_HEIGHT * scale;
  const ready = qrDataUrl !== null;

  const whatsappLink = buildWhatsAppLink(
    member.whatsapp ?? member.phone,
    copy.whatsappMessage({
      name: member.name,
      gym: gym.name,
      rollNo: member.roll_no,
      validTill: member.expiry_date ? formatDate(member.expiry_date) : null,
    }),
  );

  /** One face of the right card type. */
  const renderFace = (face: CardSide, print: boolean): ReactNode =>
    member.type === 'karate' ? (
      <KarateCard
        side={face}
        member={member}
        gym={gym}
        qrDataUrl={qrDataUrl}
        feeGrid={feeGrid}
        showFeeStatus={showFeeStatus}
        print={print}
        coachName={data.coachName}
        exams={data.exams}
      />
    ) : (
      <GymCard
        side={face}
        member={member}
        gym={gym}
        qrDataUrl={qrDataUrl}
        feeGrid={feeGrid}
        showFeeStatus={showFeeStatus}
        print={print}
      />
    );

  const faceStyle = {
    position: 'absolute' as const,
    inset: 0,
    backfaceVisibility: 'hidden' as const,
    WebkitBackfaceVisibility: 'hidden' as const,
  };

  return (
    <div className="flex flex-col gap-5">
      <style dangerouslySetInnerHTML={{ __html: PRINT_CSS }} />

      {backLink}

      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-display sm:text-3xl">{t('members.card')}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <span className="font-medium text-text">
              {member.name}
            </span>
            <span className="font-mono tabular-nums">{member.roll_no}</span>
            <span>{MEMBER_TYPE_LABELS[member.type]}</span>
            <Badge variant={memberStatusVariant(member.status)} size="sm">
              {MEMBER_STATUS_LABELS[member.status]}
            </Badge>
          </p>
        </div>
      </header>

      {member.status !== 'active' && (
        <p role="status" className="rounded-3xl border border-warning/50 bg-warning/10 px-5 py-3 text-sm">
          {copy.inactiveNote}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        {/* Preview with flip */}
        <section aria-label={copy.previewTitle} className="rounded-4xl border border-border/40 bg-surface p-5 sm:p-8">
          <div ref={panelRef} className="relative w-full">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute"
              style={{
                left: '8%',
                right: '8%',
                top: '14%',
                bottom: '-4%',
                background: `${accent}2E`,
                filter: 'blur(48px)',
                borderRadius: 999,
              }}
            />

            <div className="relative mx-auto" style={{ width: cardWidth, height: cardHeight, perspective: 1400 }}>
              <motion.div
                initial={false}
                animate={{ rotateY: side === 'back' ? 180 : 0 }}
                transition={reducedMotion ? { duration: 0 } : { duration: 0.7, ease: EASE_OUT_EXPO }}
                style={{ position: 'relative', width: cardWidth, height: cardHeight, transformStyle: 'preserve-3d' }}
              >
                <div style={faceStyle} aria-hidden={side !== 'front'} inert={side !== 'front'}>
                  <ScaledCard scale={scale} className="rounded-[18px]">
                    {renderFace('front', false)}
                  </ScaledCard>
                </div>
                <div
                  style={{ ...faceStyle, transform: 'rotateY(180deg)' }}
                  aria-hidden={side !== 'back'}
                  inert={side !== 'back'}
                >
                  <ScaledCard scale={scale} className="rounded-[18px]">
                    {renderFace('back', false)}
                  </ScaledCard>
                </div>
              </motion.div>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <div role="group" aria-label={t('members.card')} className="inline-flex rounded-full border border-border/50 bg-tile p-1">
              {(['front', 'back'] as const).map((face) => (
                <button suppressHydrationWarning
                  key={face}
                  type="button"
                  aria-pressed={side === face}
                  onClick={() => setSide(face)}
                  className={cn(
                    'h-11 rounded-full px-6 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:h-10',
                    side === face ? 'bg-accent text-accent-ink' : 'text-text/80 hover:text-text',
                  )}
                >
                  {face === 'front' ? t('members.frontSide') : t('members.backSide')}
                </button>
              ))}
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              arrow={false}
              magnetic={false}
              icon={<FlipHorizontal2 className="size-4" aria-hidden="true" />}
              onClick={() => setSide((current) => (current === 'front' ? 'back' : 'front'))}
            >
              {copy.flip}
            </Button>
          </div>
        </section>

        {/* Actions */}
        <section aria-label={copy.actionsTitle} className="flex flex-col gap-5 rounded-4xl border border-border/40 bg-surface p-5 sm:p-6">
          <h2 className="text-lg font-semibold tracking-display">{copy.actionsTitle}</h2>

          <div className="flex flex-col gap-3">
            <Button
              type="button"
              variant="primary"
              size="lg"
              fullWidth
              disabled={!ready}
              icon={<Printer className="size-5" aria-hidden="true" />}
              onClick={() => runPrint(false)}
            >
              {t('actions.print')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              fullWidth
              arrow={false}
              disabled={!ready || pdfBusy}
              icon={<Download className="size-5" aria-hidden="true" />}
              onClick={() => void savePdf()}
            >
              {pdfBusy ? 'Preparing PDF...' : `${t('actions.download')} PDF`}
            </Button>
            {!ready && (
              <p role="status" className={cn('text-sm', qrFailed ? 'text-danger' : 'text-muted')}>
                {qrFailed ? copy.qrFailed : copy.preparing}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-3 border-t border-border/40 pt-5">
            <h3 className="text-sm font-semibold text-muted">{copy.sendTitle}</h3>
            {whatsappLink ? (
              <>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  fullWidth
                  arrow={false}
                  disabled={!ready || pdfBusy}
                  icon={<MessageCircle className="size-4" aria-hidden="true" />}
                  onClick={() =>
                    void sharePdf(
                      copy.whatsappMessage({
                        name: member.name,
                        gym: gym.name,
                        rollNo: member.roll_no,
                        validTill: member.expiry_date ? formatDate(member.expiry_date) : null,
                      }),
                      whatsappLink,
                    )
                  }
                >
                  {pdfBusy ? 'Preparing PDF...' : 'Send card PDF on WhatsApp'}
                </Button>
                <Button
                  href={whatsappLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="secondary"
                  size="md"
                  fullWidth
                  arrow={false}
                  icon={<MessageCircle className="size-4" aria-hidden="true" />}
                >
                  {t('actions.whatsapp')} (message only)
                </Button>
              </>
            ) : (
              <p className="text-sm text-muted">{copy.noWhatsapp}</p>
            )}
          </div>

          <div className="flex flex-col gap-4 border-t border-border/40 pt-5">
            <div className="flex items-center justify-between gap-3">
              <span id="fee-year-label" className="text-sm font-semibold text-muted">
                {copy.feeYear}
              </span>
              <div className="inline-flex items-center gap-1" role="group" aria-labelledby="fee-year-label">
                <Button
                  type="button"
                  iconOnly
                  variant="ghost"
                  size="sm"
                  magnetic={false}
                  aria-label={copy.previousYear}
                  disabled={year <= minYear}
                  icon={<ChevronLeft className="size-4" aria-hidden="true" />}
                  onClick={() => setYear((current) => Math.max(minYear, current - 1))}
                />
                <span className="min-w-14 text-center font-mono text-sm font-semibold tabular-nums">{year}</span>
                <Button
                  type="button"
                  iconOnly
                  variant="ghost"
                  size="sm"
                  magnetic={false}
                  aria-label={copy.nextYear}
                  disabled={year >= maxYear}
                  icon={<ChevronRight className="size-4" aria-hidden="true" />}
                  onClick={() => setYear((current) => Math.min(maxYear, current + 1))}
                />
              </div>
            </div>

            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p id="blank-boxes-label" className="text-sm font-semibold">
                  {copy.blankBoxes}
                </p>
                <p className="mt-0.5 text-[13px] text-muted">{copy.blankBoxesHint}</p>
              </div>
              <button suppressHydrationWarning
                type="button"
                role="switch"
                aria-checked={!showFeeStatus}
                aria-labelledby="blank-boxes-label"
                onClick={() => setShowFeeStatus((current) => !current)}
                className={cn(
                  "relative mt-0.5 h-7 w-12 shrink-0 rounded-full border transition-colors before:absolute before:-inset-2 before:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent",
                  !showFeeStatus ? 'border-accent bg-accent' : 'border-border/60 bg-tile',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute left-0.5 top-0.5 size-6 rounded-full transition-transform duration-300 motion-reduce:transition-none',
                    !showFeeStatus ? 'translate-x-5 bg-accent-ink' : 'translate-x-0 bg-muted',
                  )}
                />
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t border-border/40 pt-5 text-[13px] text-muted">
            <p>{copy.sizeNote}</p>
            <p>{copy.printTip}</p>
          </div>
        </section>
      </div>

      {/* Printable pair: hidden on screen, shown alone by the print stylesheet. Front is page 1, back is page 2. */}
      {ready && (
        <PrintHost>
          <div className="card-sheet">
            <ScaledCard print>{renderFace('front', true)}</ScaledCard>
          </div>
          <div className="card-sheet">
            <ScaledCard print>{renderFace('back', true)}</ScaledCard>
          </div>
        </PrintHost>
      )}
    </div>
  );
}
