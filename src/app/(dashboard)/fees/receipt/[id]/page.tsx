'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useParams } from 'next/navigation';
import { ArrowLeft, Download, FileQuestion, MessageCircle, Printer, RefreshCw, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/Button';
import { Logo } from '@/components/ui/Logo';
import { t, type TranslationKey } from '@/constants/translations';
import { useAuth } from '@/hooks/useAuth';
import { feeBalance } from '@/lib/fees';
import { createClient } from '@/lib/supabase/client';
import { buildWhatsAppLink, formatDate, formatDateTime, formatPKR } from '@/lib/utils';
import type { FeeRow, PaymentMethod } from '@/types/fee';
import type { Gym, MemberType } from '@/types/member';

/* ------------------------------ Types and constants ------------------------------ */

interface ReceiptMember {
  id: string;
  name: string;
  roll_no: string;
  phone: string;
  whatsapp: string | null;
  type: MemberType;
}

/** One month of the receipt. `admission_amount` + `monthly_amount` = `amount`; the admission part is 0 after the join month. */
interface ReceiptItem {
  month: number;
  year: number;
  amount: number;
  discount: number;
  paid_amount: number;
  admission_amount: number;
  monthly_amount: number;
}

interface ReceiptDocument {
  receipt_no: string;
  member_id: string;
  member_name: string;
  member_roll_no: string;
  items: ReceiptItem[];
  total_amount: number;
  total_discount: number;
  total_paid: number;
  method: PaymentMethod;
  received_by_name: string | null;
  paid_at: string;
}

/** The member row of the receipt query, with what is needed to split the join month into admission and monthly fee. */
interface ReceiptMemberRow extends ReceiptMember {
  join_date: string;
  package: { admission_fee: number | null } | Array<{ admission_fee: number | null }> | null;
}

interface ReceiptData {
  receipt: ReceiptDocument;
  member: ReceiptMember;
  /** Money still owed on the months of this receipt (part payments). */
  balanceDue: number;
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; data: ReceiptData }
  | { kind: 'missing' }
  | { kind: 'error' };

/** Same format as next_receipt_no() in the database, for example RC2026-00001. */
const RECEIPT_NO_PATTERN = /^RC\d{4}-\d{5,}$/;

/** Id of the element that holds the printable receipt. The print stylesheet shows only this element. */
const PRINT_HOST_ID = 'gymora-receipt-print';

const MONTH_KEYS = [
  'months.jan',
  'months.feb',
  'months.mar',
  'months.apr',
  'months.may',
  'months.jun',
  'months.jul',
  'months.aug',
  'months.sep',
  'months.oct',
  'months.nov',
  'months.dec',
] as const satisfies readonly TranslationKey[];

const METHOD_KEYS = {
  cash: 'payment.cash',
  easypaisa: 'payment.easypaisa',
  jazzcash: 'payment.jazzcash',
  bank: 'payment.bank',
} as const satisfies Record<PaymentMethod, TranslationKey>;

/*
 * Print stylesheet. The receipt is printed on A5 paper. Everything in the app except the print host is hidden.
 * Backgrounds are kept (the PAID stamp) through print-color-adjust.
 */
const PRINT_CSS = `
#${PRINT_HOST_ID} { display: none; }
@media print {
  @page { size: A5; margin: 10mm; }
  html, body { margin: 0 !important; padding: 0 !important; background: #ffffff !important; height: auto !important; }
  body > *:not(#${PRINT_HOST_ID}) { display: none !important; }
  #${PRINT_HOST_ID} { display: block !important; }
  #${PRINT_HOST_ID} .receipt-sheet {
    max-width: none !important; width: 100% !important; padding: 0 !important; margin: 0 !important;
    border-radius: 0 !important; box-shadow: none !important; border: 0 !important;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
}
`;

/* ------------------------------ Helpers ------------------------------ */

/**
 * The admission part of a fee row. Only the join-month row of a package with an admission fee has one
 * (gym: Rs 1,000 = Rs 200 admission + Rs 800 monthly). It can never be more than the row amount.
 */
function admissionPart(row: { month: number; year: number; amount: number }, joinDate: string, admissionFee: number): number {
  if (admissionFee <= 0) return 0;
  const isJoinMonth = Number(joinDate.slice(0, 4)) === row.year && Number(joinDate.slice(5, 7)) === row.month;
  return isJoinMonth ? Math.min(Math.round(admissionFee), row.amount) : 0;
}

function decodeId(raw: string | undefined): string {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

/** Renders its children into a host element on <body>, so the print stylesheet can show only the receipt. */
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

/* ------------------------------ Receipt sheet ------------------------------ */

interface ReceiptSheetProps {
  gym: Gym | null;
  data: ReceiptData;
}

/**
 * The paper receipt. It always uses fixed light colours, because it is a printed document
 * and must look the same in the dark and the light dashboard theme.
 */
function ReceiptSheet({ gym, data }: ReceiptSheetProps) {
  const { receipt, balanceDue } = data;
  const contact = [gym?.address, gym?.city].filter(Boolean).join(', ');
  const phone = gym?.phone ?? null;

  return (
    <article
      aria-label={`${t('fees.receipt')} ${receipt.receipt_no}`}
      className="receipt-sheet mx-auto w-full max-w-[40rem] rounded-3xl bg-white p-6 text-[#0C1010] shadow-[0_24px_80px_-32px_rgba(0,0,0,0.6)] sm:p-10"
    >
      <header className="flex flex-wrap items-start justify-between gap-6">
        <Logo variant="lockup" size="lg" gym={gym} onLight />
        <div className="text-end">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#5C5C57]">{t('fees.receipt')}</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums">{receipt.receipt_no}</p>
          <p className="mt-1 font-mono text-[13px] tabular-nums text-[#5C5C57]">{formatDateTime(receipt.paid_at)}</p>
        </div>
      </header>

      {(contact || phone) && (
        <p className="mt-5 text-[13px] leading-relaxed text-[#5C5C57]">
          {contact}
          {contact && phone ? ' - ' : ''}
          {phone && <span className="font-mono tabular-nums">{phone}</span>}
        </p>
      )}

      <hr className="my-6 border-[#E4E4DF]" />

      <section aria-label="Received from" className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#5C5C57]">Received from</p>
          <p className="mt-1 text-lg font-semibold leading-snug">{receipt.member_name}</p>
          <p className="font-mono text-[13px] tabular-nums text-[#5C5C57]">{receipt.member_roll_no}</p>
        </div>
        <div className="sm:text-end">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#5C5C57]">Paid by</p>
          <p className="mt-1 text-lg font-semibold leading-snug">{t(METHOD_KEYS[receipt.method])}</p>
          {receipt.received_by_name && (
            <p className="text-[13px] text-[#5C5C57]">
              {t('fees.receivedBy')} {receipt.received_by_name}
            </p>
          )}
        </div>
      </section>

      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[20rem] border-collapse text-sm">
          <caption className="sr-only">{`${t('fees.receipt')} ${receipt.receipt_no}`}</caption>
          <thead>
            <tr className="border-b border-[#0C1010] text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5C5C57]">
              <th scope="col" className="py-2 pe-3 text-start font-semibold">
                Description
              </th>
              <th scope="col" className="py-2 ps-3 text-end font-semibold">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {receipt.items.flatMap((item) => {
              const period = `${t(MONTH_KEYS[item.month - 1] ?? 'months.jan')} ${item.year}`;
              const key = `${item.year}-${item.month}`;
              const rows = [
                <tr key={`${key}-monthly`} className="border-b border-[#E4E4DF]">
                  <td className="py-3 pe-3">
                    <span className="block font-medium">Monthly fee</span>
                    <span className="block text-[12px] text-[#5C5C57]">{period}</span>
                  </td>
                  <td className="py-3 ps-3 text-end font-mono tabular-nums">{formatPKR(item.monthly_amount)}</td>
                </tr>,
              ];
              if (item.admission_amount > 0) {
                rows.unshift(
                  <tr key={`${key}-label`}>
                    <td colSpan={2} className="pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5C5C57]">
                      Admission + first month ({period})
                    </td>
                  </tr>,
                  <tr key={`${key}-admission`} className="border-b border-[#E4E4DF]">
                    <td className="py-3 pe-3">
                      <span className="block font-medium">Admission fee</span>
                      <span className="block text-[12px] text-[#5C5C57]">One time, with the first month</span>
                    </td>
                    <td className="py-3 ps-3 text-end font-mono tabular-nums">{formatPKR(item.admission_amount)}</td>
                  </tr>,
                );
              }
              return rows;
            })}
          </tbody>
          <tfoot>
            <tr>
              <td className="pt-4 pe-3 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#5C5C57]">Subtotal</td>
              <td className="pt-4 ps-3 text-end font-mono tabular-nums">{formatPKR(receipt.total_amount)}</td>
            </tr>
            {receipt.total_discount > 0 && (
              <tr>
                <td className="pt-2 pe-3 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#5C5C57]">Discount</td>
                <td className="pt-2 ps-3 text-end font-mono tabular-nums">- {formatPKR(receipt.total_discount)}</td>
              </tr>
            )}
            <tr className="border-t border-[#0C1010]">
              <td className="pt-3 pe-3 text-[12px] font-semibold uppercase tracking-[0.14em]">Total {t('fees.paidAmount').toLowerCase()}</td>
              <td className="pt-3 ps-3 text-end font-mono text-lg font-bold tabular-nums">{formatPKR(receipt.total_paid)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {balanceDue > 0 && (
        <p className="mt-5 rounded-2xl border border-[#E4B300] bg-[#FFF6D6] px-4 py-3 text-sm">
          {t('fees.balance')}: <span className="font-mono font-semibold tabular-nums">{formatPKR(balanceDue)}</span>
        </p>
      )}

      <footer className="mt-8 flex flex-wrap items-end justify-between gap-4 border-t border-[#E4E4DF] pt-5">
        <div>
          <p className="text-sm font-semibold">Thank you!</p>
          <p className="mt-1 text-[12px] text-[#5C5C57]">This is a computer generated receipt.</p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <span className="rounded-full bg-[#0C1010] px-4 py-1.5 text-[12px] font-bold uppercase tracking-[0.2em] text-[#FF1F3D]">
            {balanceDue > 0 ? t('status.fee.partial') : t('status.fee.paid')}
          </span>
          <span className="text-[11px] uppercase tracking-[0.18em] text-[#8D8D87]">Powered by Gymora</span>
        </div>
      </footer>
    </article>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function ReceiptPage() {
  const params = useParams<{ id: string }>();
  const { profile, gym, role, loading: authLoading } = useAuth();
  const gymId = profile?.gym_id ?? null;
  const receiptNo = decodeId(params.id);

  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [reloadKey, setReloadKey] = useState<number>(0);

  const load = useCallback(async (): Promise<boolean> => {
    if (!gymId) return false;
    if (!RECEIPT_NO_PATTERN.test(receiptNo)) {
      setState({ kind: 'missing' });
      return true;
    }
    const supabase = createClient();

    const { data: feeData, error: feeError } = await supabase
      .from('fees')
      .select('*')
      .eq('gym_id', gymId)
      .eq('receipt_no', receiptNo)
      .order('year', { ascending: true })
      .order('month', { ascending: true });
    if (feeError) {
      setState({ kind: 'error' });
      return true;
    }

    const rows = (feeData ?? []) as unknown as FeeRow[];
    const first = rows[0];
    if (!first) {
      setState({ kind: 'missing' });
      return true;
    }

    const receiverId = rows.find((row) => row.received_by)?.received_by ?? null;
    const [memberResult, receiverResult] = await Promise.all([
      supabase
        .from('members')
        .select('id, name, roll_no, phone, whatsapp, type, join_date, package:packages(admission_fee)')
        .eq('id', first.member_id)
        .eq('gym_id', gymId)
        .maybeSingle(),
      receiverId
        ? supabase.from('profiles').select('full_name').eq('id', receiverId).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (memberResult.error) {
      setState({ kind: 'error' });
      return true;
    }
    const member = memberResult.data as unknown as ReceiptMemberRow | null;
    if (!member) {
      setState({ kind: 'missing' });
      return true;
    }

    const receiverName = (receiverResult.data as { full_name?: string } | null)?.full_name ?? null;
    const latest = rows.reduce((max, row) => (row.updated_at > max ? row.updated_at : max), first.updated_at);

    const packageRow = Array.isArray(member.package) ? (member.package[0] ?? null) : member.package;
    const admissionFee = packageRow?.admission_fee ?? 0;

    const receipt: ReceiptDocument = {
      receipt_no: receiptNo,
      member_id: member.id,
      member_name: member.name,
      member_roll_no: member.roll_no,
      items: rows.map((row) => {
        const admission = admissionPart(row, member.join_date, admissionFee);
        return {
          month: row.month,
          year: row.year,
          amount: row.amount,
          discount: row.discount,
          paid_amount: row.paid_amount,
          admission_amount: admission,
          monthly_amount: row.amount - admission,
        };
      }),
      total_amount: rows.reduce((sum, row) => sum + row.amount, 0),
      total_discount: rows.reduce((sum, row) => sum + row.discount, 0),
      total_paid: rows.reduce((sum, row) => sum + row.paid_amount, 0),
      method: first.method ?? 'cash',
      received_by_name: receiverName,
      paid_at: latest,
    };

    setState({ kind: 'ready', data: { receipt, member, balanceDue: rows.reduce((sum, row) => sum + feeBalance(row), 0) } });
    return true;
  }, [gymId, receiptNo]);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    setState({ kind: 'loading' });
    void load().catch(() => {
      if (!cancelled) setState({ kind: 'error' });
    });
    return () => {
      cancelled = true;
    };
  }, [authLoading, load, reloadKey]);

  const data = state.kind === 'ready' ? state.data : null;

  const whatsappLink = useMemo(() => {
    if (!data) return null;
    const { receipt, member, balanceDue } = data;
    const gymName = gym?.name ?? 'Gymora';
    const months = receipt.items.map((item) => `${t(MONTH_KEYS[item.month - 1] ?? 'months.jan')} ${item.year}`).join(', ');
    const method = t(METHOD_KEYS[receipt.method]);
    const total = formatPKR(receipt.total_paid);
    const date = formatDate(receipt.paid_at);
    const balanceText = balanceDue > 0 ? formatPKR(balanceDue) : null;

    const message = `Assalam o Alaikum ${member.name}, thank you for your payment. Receipt ${receipt.receipt_no}: ${months}, ${total} received by ${method} on ${date}.${balanceText ? ` Balance due: ${balanceText}.` : ''} - ${gymName}`;

    return buildWhatsAppLink(member.whatsapp ?? member.phone, message);
  }, [data, gym?.name]);

  /** Opens the print window. For a PDF the browser's "Save as PDF" printer is used. */
  const runPrint = (asPdf: boolean): void => {
    if (!data) return;
    const previousTitle = document.title;
    const restoreTitle = (): void => {
      document.title = previousTitle;
      window.removeEventListener('afterprint', restoreTitle);
    };
    // The browser proposes the page title as the PDF file name.
    document.title = `receipt-${data.receipt.receipt_no}`;
    window.addEventListener('afterprint', restoreTitle);
    if (asPdf) toast.message('In the print window choose \u201CSave as PDF\u201D as the printer.');
    window.requestAnimationFrame(() => window.print());
  };

  /* Trainers do not handle money (the middleware redirects them). */
  if (!authLoading && role === 'trainer') {
    return (
      <div className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
        <ShieldAlert className="size-8 text-accent" aria-hidden="true" />
        <h1 className="text-xl font-semibold tracking-display">Receipts are handled by the owner and reception</h1>
        <Button href="/attendance" variant="secondary" size="md" arrow={false} magnetic={false}>
          {t('nav.attendance')}
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <style dangerouslySetInnerHTML={{ __html: PRINT_CSS }} />

      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Button
            href="/fees"
            variant="ghost"
            size="sm"
            arrow={false}
            magnetic={false}
            icon={<ArrowLeft className="size-4" aria-hidden="true" />}
            className="-ms-3"
          >
            {t('fees.title')}
          </Button>
          <h1 className="mt-2 text-3xl font-semibold tracking-display sm:text-4xl">{t('fees.receipt')}</h1>
          <p className="mt-2 font-mono text-muted tabular-nums">{receiptNo || '-'}</p>
        </div>

        {data && (
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="primary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<Download className="size-4" aria-hidden="true" />}
              onClick={() => runPrint(true)}
            >
              {`${t('actions.download')} PDF`}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="md"
              arrow={false}
              magnetic={false}
              icon={<Printer className="size-4" aria-hidden="true" />}
              onClick={() => runPrint(false)}
            >
              {t('actions.print')}
            </Button>
            {whatsappLink ? (
              <Button
                href={whatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                variant="white"
                size="md"
                arrow={false}
                magnetic={false}
                icon={<MessageCircle className="size-4" aria-hidden="true" />}
              >
                Send on WhatsApp
              </Button>
            ) : (
              <Button type="button" variant="white" size="md" arrow={false} magnetic={false} disabled icon={<MessageCircle className="size-4" aria-hidden="true" />}>
                No WhatsApp number
              </Button>
            )}
          </div>
        )}
      </header>

      {state.kind === 'loading' && (
        <div role="status" aria-label={t('states.loading')} className="flex flex-col gap-4 rounded-3xl bg-white p-6 sm:p-10">
          <span className="skeleton h-12 w-2/3 rounded-full" />
          <span className="skeleton h-4 w-1/2 rounded-full" />
          <span className="skeleton h-24 rounded-2xl" />
          <span className="skeleton h-40 rounded-2xl" />
        </div>
      )}

      {state.kind === 'error' && (
        <div role="alert" className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
          <ShieldAlert className="size-8 text-danger" aria-hidden="true" />
          <h2 className="text-xl font-semibold tracking-display">{t('states.error')}</h2>
          <p className="max-w-sm text-muted">Could not load this receipt. Check your connection and try again.</p>
          <Button
            type="button"
            variant="secondary"
            size="md"
            arrow={false}
            magnetic={false}
            icon={<RefreshCw className="size-4" aria-hidden="true" />}
            onClick={() => setReloadKey((key) => key + 1)}
          >
            {t('actions.retry')}
          </Button>
        </div>
      )}

      {state.kind === 'missing' && (
        <div role="status" className="flex flex-col items-center gap-4 rounded-4xl border border-border/40 bg-surface px-6 py-14 text-center">
          <FileQuestion className="size-8 text-accent" aria-hidden="true" />
          <h2 className="text-xl font-semibold tracking-display">Receipt not found</h2>
          <p className="max-w-sm text-muted">
            There is no receipt with this number. If a month was paid again later, its newest receipt number replaces the older one.
          </p>
          <Button href="/fees" variant="secondary" size="md" arrow={false} magnetic={false}>
            {t('fees.title')}
          </Button>
        </div>
      )}

      {data && (
        <>
          <ReceiptSheet gym={gym} data={data} />
          <PrintHost>
            <ReceiptSheet gym={gym} data={data} />
          </PrintHost>
        </>
      )}
    </div>
  );
}
