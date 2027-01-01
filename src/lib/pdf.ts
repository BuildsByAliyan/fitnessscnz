import { createElement as h, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { Document, Font, Image, Page, Path, StyleSheet, Svg, Text, View, pdf, type DocumentProps } from '@react-pdf/renderer';
import { LOGO_MARK_SRC } from '@/constants/brand';
import { BELTS } from '@/constants/config';
import { monthLabelLong } from '@/lib/fees';
import { formatDate, formatDateTime, formatDuration, formatPKR, formatTime, initials } from '@/lib/utils';
import type { AttendanceWithMember } from '@/types/attendance';
import type { MonthlyProfit } from '@/types/expense';
import type { FeeGridYear, FeeReceipt, PaymentMethod } from '@/types/fee';
import type { Gym, MemberWithRelations } from '@/types/member';
import type { AdmissionSlipData } from '@/lib/admissionSlip';
import { BACK, CARD_BACK_IMAGE, CARD_FRONT_IMAGE, FRONT, type CardRect } from '@/components/cards/cardLayout';

/*
 * PDF builders (@react-pdf/renderer). Everything runs in the browser: build a document, then call downloadPdf().
 *
 *   buildReceiptDocument        fee receipt, A5 (a first-month receipt lists the Admission fee and the Monthly fee as two lines)
 *   buildProfitReportDocument   monthly profit report, A4
 *   buildAttendanceReportDocument  attendance report, A4
 *   buildMemberCardDocument     member card front + back on the card artwork (88.9 x 50.8 mm), one page per side
 *   buildAdmissionSlipDocument  online admission form, A4, two copies (gym copy and member copy) with the photo
 *
 * Fonts: Inter (public/fonts/Inter-*.woff), registered once by registerPdfFonts().
 * The PDFs are English only and read left to right.
 * Pictures (logo, member photo) are optional: if one cannot be loaded, downloadPdf() builds the file again without pictures.
 */

/* ------------------------------ Types ------------------------------ */

/** The gym fields the documents need. A full Gym row also fits. */
export type PdfGym = Pick<Gym, 'name' | 'tagline' | 'logo_url' | 'accent_color' | 'phone' | 'address' | 'city'>;

export interface PdfBuildOptions {
  /** False leaves out the logo and the member photo (used for the retry when a picture cannot be loaded). Default true. */
  includeImages?: boolean;
}

type PdfDocument = ReactElement<DocumentProps>;
type PdfBuilder = (options: PdfBuildOptions) => PdfDocument;

export interface ReceiptPdfInput {
  gym: PdfGym;
  receipt: FeeReceipt;
  /** Money still owed on the months of this receipt (part payment). */
  balanceDue?: number;
}

export interface ProfitReportPdfInput {
  gym: PdfGym;
  year: number;
  /** One entry per month, in any order. */
  months: readonly MonthlyProfit[];
}

export interface AttendanceReportPdfInput {
  gym: PdfGym;
  /** Period shown in the header, "YYYY-MM-DD". */
  from: string;
  to: string;
  rows: readonly AttendanceWithMember[];
}

export interface MemberCardPdfInput {
  gym: PdfGym;
  member: MemberWithRelations;
  /** PNG data URL of the member's QR code (see lib/qr.ts generateQrDataUrl). */
  qrDataUrl: string | null;
  /** Twelve months of fees for the year printed on the back. */
  feeGrid: FeeGridYear;
  /** False prints empty boxes, for cards where the months are stamped by hand. Default true. */
  showFeeStatus?: boolean;
  /** Karate cards: name of the coach. */
  coachName?: string | null;
  /** The member's name drawn by the browser (see renderNameImage), so Urdu and Arabic names print correctly. */
  nameImage?: string | null;
}

/* ------------------------------ Fonts and palette ------------------------------ */

const FONT_FAMILY = 'Inter';
const FONT_FILES = [
  { weight: 400, file: 'Inter-400.woff' },
  { weight: 500, file: 'Inter-500.woff' },
  { weight: 600, file: 'Inter-600.woff' },
  { weight: 700, file: 'Inter-700.woff' },
] as const;

let fontsRegistered = false;

/** Registers Inter once. Safe to call many times. */
export function registerPdfFonts(): void {
  if (fontsRegistered) return;
  fontsRegistered = true;
  const origin = typeof window !== 'undefined' ? window.location.origin : (process.env.NEXT_PUBLIC_SITE_URL ?? '');
  Font.register({
    family: FONT_FAMILY,
    fonts: FONT_FILES.map((entry) => ({ src: `${origin}/fonts/${entry.file}`, fontWeight: entry.weight })),
  });
  // Never split a word with a hyphen.
  Font.registerHyphenationCallback((word) => [word]);
}

const C = {
  nearBlack: '#0C1010',
  softBlack: '#141414',
  darkGray: '#222222',
  borderGray: '#474743',
  mutedGray: '#8D8D87',
  paper: '#FFFFFF',
  line: '#E4E4DF',
  muted: '#5C5C57',
  lime: '#FF1F3D',
  danger: '#C62828',
  warning: '#8A5A00',
  warningBg: '#FFF6D6',
} as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function readableInk(hex: string): string {
  const channel = (start: number): number => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.4 ? C.nearBlack : '#FFFFFF';
}

function accentOf(gym: Pick<PdfGym, 'accent_color'>): { accent: string; ink: string } {
  const accent = HEX_COLOR.test(gym.accent_color) ? gym.accent_color : C.lime;
  return { accent, ink: readableInk(accent) };
}

const METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  easypaisa: 'Easypaisa',
  jazzcash: 'JazzCash',
  bank: 'Bank transfer',
};

/* ------------------------------ Small helpers ------------------------------ */

type PdfStyle = ComponentProps<typeof View>['style'];

function V(style: PdfStyle, ...children: ReactNode[]): ReactElement {
  return h(View, { style }, ...children);
}

function T(style: PdfStyle, text: string): ReactElement {
  return h(Text, { style }, text);
}

function assetUrl(path: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : (process.env.NEXT_PUBLIC_SITE_URL ?? '');
  return `${origin}${path}`;
}

function gymAddress(gym: Pick<PdfGym, 'address' | 'city'>): string {
  return [gym.address, gym.city].filter(Boolean).join(', ');
}

function signed(amount: number): string {
  return formatPKR(amount);
}

const base = StyleSheet.create({
  // paddingTop only shows on the pages after the first: the header band pulls itself up over it (marginTop -28).
  page: { fontFamily: FONT_FAMILY, fontSize: 9.5, color: C.nearBlack, backgroundColor: C.paper, paddingTop: 28, paddingBottom: 56 },
  headerBand: {
    backgroundColor: C.nearBlack,
    paddingHorizontal: 28,
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  logo: { height: 34, maxWidth: 120, objectFit: 'contain', marginRight: 12 },
  gymName: { fontSize: 15, fontWeight: 700, color: '#FFFFFF' },
  gymMeta: { fontSize: 8, color: C.mutedGray, marginTop: 2 },
  headerRight: { alignItems: 'flex-end' },
  docKind: { fontSize: 8, fontWeight: 600, color: C.lime, letterSpacing: 2 },
  docTitle: { fontSize: 12, fontWeight: 700, color: '#FFFFFF', marginTop: 3 },
  docSub: { fontSize: 8, color: C.mutedGray, marginTop: 2 },
  accentStrip: { height: 3 },
  body: { paddingHorizontal: 28, paddingTop: 20 },
  footer: {
    position: 'absolute',
    left: 28,
    right: 28,
    bottom: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 0.75,
    borderTopColor: C.line,
    paddingTop: 6,
    fontSize: 7.5,
    color: C.muted,
  },
  label: { fontSize: 7.5, fontWeight: 600, color: C.muted, letterSpacing: 1.2 },
  tableHead: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: C.nearBlack,
    paddingBottom: 5,
  },
  th: { fontSize: 7.5, fontWeight: 600, color: C.muted, letterSpacing: 0.8 },
  row: { flexDirection: 'row', borderBottomWidth: 0.75, borderBottomColor: C.line, paddingVertical: 6, alignItems: 'center' },
});

/** Dark header with the logo (or the gym name), the document kind and a title. */
function brandedHeader(
  gym: PdfGym,
  kind: string,
  title: string,
  subtitle: string | null,
  options: PdfBuildOptions,
): ReactElement {
  const { accent } = accentOf(gym);
  const logoSrc = options.includeImages === false ? null : gym.logo_url ? gym.logo_url : assetUrl(LOGO_MARK_SRC);
  const meta = [gymAddress(gym), gym.phone].filter(Boolean).join('  |  ');

  return V(
    { marginTop: -28 },
    V(
      base.headerBand,
      V(
        base.headerLeft,
        logoSrc ? h(Image, { src: logoSrc, style: base.logo }) : null,
        V({ flexShrink: 1 }, T(base.gymName, gym.name), meta ? T(base.gymMeta, meta) : null),
      ),
      V(base.headerRight, T(base.docKind, kind.toUpperCase()), T(base.docTitle, title), subtitle ? T(base.docSub, subtitle) : null),
    ),
    V([base.accentStrip, { backgroundColor: accent }]),
  );
}

/** Footer with the generated date and page numbers, repeated on every page. */
function pageFooter(label: string): ReactElement {
  return h(
    View,
    { style: base.footer, fixed: true },
    T(undefined, `${label}  |  Generated ${formatDateTime(new Date())}`),
    h(Text, {
      render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `Page ${pageNumber} of ${totalPages}`,
    }),
  );
}

/* ------------------------------ Receipt ------------------------------ */

const receiptStyles = StyleSheet.create({
  twoCols: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 18 },
  value: { fontSize: 12, fontWeight: 700, marginTop: 3 },
  small: { fontSize: 8.5, color: C.muted, marginTop: 2 },
  month: { width: '34%', fontWeight: 500 },
  money: { width: '22%', textAlign: 'right' },
  group: { borderBottomWidth: 0.75, borderBottomColor: C.line, paddingVertical: 6 },
  groupRow: { flexDirection: 'row', alignItems: 'center' },
  subRow: { flexDirection: 'row', alignItems: 'center', marginTop: 3 },
  subLabel: { width: '34%', paddingLeft: 10, fontSize: 8.5, color: C.muted },
  subMoney: { width: '22%', textAlign: 'right', fontSize: 8.5, color: C.muted },
  totalsRow: { flexDirection: 'row', paddingTop: 10, alignItems: 'center' },
  balanceBox: {
    marginTop: 14,
    padding: 10,
    borderRadius: 6,
    backgroundColor: C.warningBg,
    borderWidth: 0.75,
    borderColor: '#E4B300',
    flexDirection: 'row',
    justifyContent: 'space-between',
    color: C.warning,
  },
  stamp: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: C.nearBlack,
    color: C.lime,
    fontSize: 8.5,
    fontWeight: 700,
    letterSpacing: 2,
  },
});

export function buildReceiptDocument(input: ReceiptPdfInput, options: PdfBuildOptions = {}): PdfDocument {
  const { gym, receipt } = input;
  const balanceDue = input.balanceDue ?? 0;

  const itemRows = receipt.items.map((item) => {
    const key = `${item.year}-${item.month}`;
    // The one-time admission fee is part of `amount` on the join month only. It never exceeds the month's amount.
    const admission = Math.min(Math.max(0, item.admission_amount ?? 0), Math.max(0, item.amount));
    const monthly = item.amount - admission;

    const cells = [
      T(receiptStyles.month, `${monthLabelLong(item.month)} ${item.year}`),
      T(receiptStyles.money, formatPKR(item.amount)),
      T(receiptStyles.money, item.discount > 0 ? `- ${formatPKR(item.discount)}` : '-'),
      T([receiptStyles.money, { fontWeight: 700 }], formatPKR(item.paid_amount)),
    ];

    if (admission <= 0) {
      return h(View, { key, style: base.row, wrap: false }, ...cells);
    }

    return h(
      View,
      { key, style: receiptStyles.group, wrap: false },
      V(receiptStyles.groupRow, ...cells),
      V(receiptStyles.subRow, T(receiptStyles.subLabel, 'Admission fee (one-time)'), T(receiptStyles.subMoney, formatPKR(admission))),
      V(receiptStyles.subRow, T(receiptStyles.subLabel, 'Monthly fee'), T(receiptStyles.subMoney, formatPKR(monthly))),
    );
  });

  return h(
    Document,
    { title: `Receipt ${receipt.receipt_no}`, author: gym.name, subject: 'Fee receipt', creator: 'Gymora', producer: 'Gymora' },
    h(
      Page,
      { size: 'A5', style: base.page, wrap: true },
      brandedHeader(gym, 'Receipt', receipt.receipt_no, formatDateTime(receipt.paid_at), options),
      V(
        base.body,
        V(
          receiptStyles.twoCols,
          V(undefined, T(base.label, 'RECEIVED FROM'), T(receiptStyles.value, receipt.member_name), T(receiptStyles.small, `Roll no ${receipt.member_roll_no}`)),
          V(
            { alignItems: 'flex-end' },
            T(base.label, 'PAID BY'),
            T(receiptStyles.value, METHOD_LABELS[receipt.method]),
            receipt.received_by_name ? T(receiptStyles.small, `Received by ${receipt.received_by_name}`) : null,
          ),
        ),
        V(
          base.tableHead,
          T([base.th, receiptStyles.month], 'MONTH'),
          T([base.th, receiptStyles.money], 'FEE'),
          T([base.th, receiptStyles.money], 'DISCOUNT'),
          T([base.th, receiptStyles.money], 'PAID'),
        ),
        ...itemRows,
        V(
          receiptStyles.totalsRow,
          T([base.th, receiptStyles.month], 'TOTAL'),
          T(receiptStyles.money, formatPKR(receipt.total_amount)),
          T(receiptStyles.money, receipt.total_discount > 0 ? `- ${formatPKR(receipt.total_discount)}` : '-'),
          T([receiptStyles.money, { fontSize: 13, fontWeight: 700 }], formatPKR(receipt.total_paid)),
        ),
        balanceDue > 0
          ? V(receiptStyles.balanceBox, T({ fontWeight: 600 }, 'Balance still due'), T({ fontWeight: 700 }, formatPKR(balanceDue)))
          : null,
        V(
          { marginTop: 22, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
          V(undefined, T({ fontSize: 10, fontWeight: 600 }, 'Thank you!'), T(receiptStyles.small, 'This is a computer generated receipt.')),
          T(receiptStyles.stamp, balanceDue > 0 ? 'PART PAID' : 'PAID'),
        ),
      ),
      pageFooter(`Receipt ${receipt.receipt_no}`),
    ),
  );
}

/* ------------------------------ Monthly profit report ------------------------------ */

const profitStyles = StyleSheet.create({
  cards: { flexDirection: 'row', marginBottom: 18 },
  card: { flexGrow: 1, flexBasis: 0, padding: 10, borderRadius: 8, borderWidth: 0.75, borderColor: C.line, marginRight: 8 },
  cardValue: { fontSize: 14, fontWeight: 700, marginTop: 4 },
  month: { width: '19%', fontWeight: 500 },
  cell: { width: '16.2%', textAlign: 'right' },
});

export function buildProfitReportDocument(input: ProfitReportPdfInput, options: PdfBuildOptions = {}): PdfDocument {
  const { gym, year } = input;
  const months = [...input.months].sort((a, b) => a.year - b.year || a.month - b.month);

  const sum = (pick: (row: MonthlyProfit) => number): number => months.reduce((total, row) => total + pick(row), 0);
  const income = sum((row) => row.income_total);
  const expenses = sum((row) => row.expense_total);
  const net = sum((row) => row.net_profit);
  const best = months.reduce<MonthlyProfit | null>((top, row) => (top === null || row.net_profit > top.net_profit ? row : top), null);

  const netColor = (value: number) => (value < 0 ? { color: C.danger, fontWeight: 700 as const } : { fontWeight: 700 as const });

  const card = (label: string, value: string, color?: string): ReactElement =>
    V(profitStyles.card, T(base.label, label), T([profitStyles.cardValue, color ? { color } : {}], value));

  const rows = months.map((row) =>
    h(
      View,
      { key: `${row.year}-${row.month}`, style: base.row, wrap: false },
      T(profitStyles.month, `${monthLabelLong(row.month)} ${row.year}`),
      T(profitStyles.cell, formatPKR(row.income_gym)),
      T(profitStyles.cell, formatPKR(row.income_karate)),
      T(profitStyles.cell, formatPKR(row.income_total)),
      T(profitStyles.cell, formatPKR(row.expense_total)),
      T([profitStyles.cell, netColor(row.net_profit)], signed(row.net_profit)),
    ),
  );

  return h(
    Document,
    { title: `Profit report ${year}`, author: gym.name, subject: 'Monthly profit report', creator: 'Gymora', producer: 'Gymora' },
    h(
      Page,
      { size: 'A4', style: base.page, wrap: true },
      brandedHeader(gym, 'Profit report', String(year), 'Income minus expenses, per month', options),
      V(
        base.body,
        V(
          profitStyles.cards,
          card('TOTAL INCOME', formatPKR(income)),
          card('TOTAL EXPENSES', formatPKR(expenses)),
          card('NET PROFIT', signed(net), net < 0 ? C.danger : undefined),
          best && best.net_profit > 0 ? card('BEST MONTH', `${monthLabelLong(best.month)}`) : null,
        ),
        h(
          View,
          { style: base.tableHead, fixed: true },
          T([base.th, profitStyles.month], 'MONTH'),
          T([base.th, profitStyles.cell], 'GYM INCOME'),
          T([base.th, profitStyles.cell], 'KARATE INCOME'),
          T([base.th, profitStyles.cell], 'TOTAL INCOME'),
          T([base.th, profitStyles.cell], 'EXPENSES'),
          T([base.th, profitStyles.cell], 'NET PROFIT'),
        ),
        ...rows,
        months.length === 0 ? T({ marginTop: 14, color: C.muted }, 'There is no income or expense data for this period.') : null,
        months.length > 0
          ? V(
              { flexDirection: 'row', paddingTop: 10, alignItems: 'center' },
              T([base.th, profitStyles.month], 'TOTAL'),
              T([profitStyles.cell, { fontWeight: 700 }], formatPKR(sum((row) => row.income_gym))),
              T([profitStyles.cell, { fontWeight: 700 }], formatPKR(sum((row) => row.income_karate))),
              T([profitStyles.cell, { fontWeight: 700 }], formatPKR(income)),
              T([profitStyles.cell, { fontWeight: 700 }], formatPKR(expenses)),
              T([profitStyles.cell, netColor(net)], signed(net)),
            )
          : null,
        months.length > 0
          ? T({ marginTop: 16, fontSize: 8, color: C.muted }, 'Income is counted on the day the fee was received. General expenses are included in total expenses and net profit, but not in the gym or karate profit.')
          : null,
      ),
      pageFooter(`Profit report ${year}`),
    ),
  );
}

/* ------------------------------ Attendance report ------------------------------ */

const attendanceStyles = StyleSheet.create({
  stats: { flexDirection: 'row', marginBottom: 16 },
  stat: { flexGrow: 1, flexBasis: 0, padding: 10, borderRadius: 8, borderWidth: 0.75, borderColor: C.line, marginRight: 8 },
  statValue: { fontSize: 14, fontWeight: 700, marginTop: 4 },
  date: { width: '14%' },
  roll: { width: '13%', fontWeight: 600 },
  name: { width: '27%', paddingRight: 4 },
  type: { width: '9%' },
  time: { width: '12%' },
  duration: { width: '12%', textAlign: 'right' },
  session: { width: '13%', textAlign: 'right' },
});

const SESSION_LABELS: Record<string, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

export function buildAttendanceReportDocument(input: AttendanceReportPdfInput, options: PdfBuildOptions = {}): PdfDocument {
  const { gym } = input;
  const rows = [...input.rows].sort((a, b) => a.check_in_time.localeCompare(b.check_in_time));
  const period = input.from === input.to ? formatDate(input.from) : `${formatDate(input.from)} to ${formatDate(input.to)}`;

  const uniqueMembers = new Set(rows.map((row) => row.member_id)).size;
  const timed = rows.filter((row) => row.duration_minutes !== null);
  const averageMinutes = timed.length > 0 ? Math.round(timed.reduce((total, row) => total + (row.duration_minutes ?? 0), 0) / timed.length) : null;

  const stat = (label: string, value: string): ReactElement => V(attendanceStyles.stat, T(base.label, label), T(attendanceStyles.statValue, value));

  const body = rows.map((row) =>
    h(
      View,
      { key: row.id, style: base.row, wrap: false },
      T(attendanceStyles.date, formatDate(row.date)),
      T(attendanceStyles.roll, row.member.roll_no),
      T(attendanceStyles.name, row.member.name),
      T(attendanceStyles.type, row.member.type === 'karate' ? 'Karate' : 'Gym'),
      T(attendanceStyles.time, formatTime(row.check_in_time)),
      T(attendanceStyles.time, row.check_out_time ? formatTime(row.check_out_time) : '-'),
      T(attendanceStyles.duration, row.duration_minutes !== null ? formatDuration(row.duration_minutes) : '-'),
      T(attendanceStyles.session, SESSION_LABELS[row.session] ?? row.session),
    ),
  );

  return h(
    Document,
    { title: `Attendance report ${input.from} to ${input.to}`, author: gym.name, subject: 'Attendance report', creator: 'Gymora', producer: 'Gymora' },
    h(
      Page,
      { size: 'A4', style: base.page, wrap: true },
      brandedHeader(gym, 'Attendance report', period, `${rows.length} ${rows.length === 1 ? 'visit' : 'visits'}`, options),
      V(
        base.body,
        V(
          attendanceStyles.stats,
          stat('VISITS', String(rows.length)),
          stat('MEMBERS', String(uniqueMembers)),
          stat('AVERAGE STAY', averageMinutes === null ? '-' : formatDuration(averageMinutes)),
        ),
        h(
          View,
          { style: base.tableHead, fixed: true },
          T([base.th, attendanceStyles.date], 'DATE'),
          T([base.th, attendanceStyles.roll], 'ROLL NO'),
          T([base.th, attendanceStyles.name], 'MEMBER'),
          T([base.th, attendanceStyles.type], 'TYPE'),
          T([base.th, attendanceStyles.time], 'IN'),
          T([base.th, attendanceStyles.time], 'OUT'),
          T([base.th, attendanceStyles.duration], 'STAY'),
          T([base.th, attendanceStyles.session], 'SESSION'),
        ),
        ...body,
        rows.length === 0 ? T({ marginTop: 14, color: C.muted }, 'There are no visits in this period.') : null,
      ),
      pageFooter(`Attendance ${input.from} to ${input.to}`),
    ),
  );
}

/* ------------------------------ Member card (front + back) ------------------------------ */

/**
 * The card is the artwork in public/brand (card-front.jpg, card-back.jpg) with the member's details on top.
 * Page size is the artwork's own size, 252 x 144 pt (88.9 x 50.8 mm). Positions come from cardLayout.ts,
 * the same file the screen card uses.
 */
const CARD_WIDTH = 252;
const CARD_HEIGHT = 144;
const ACCENT = '#FF1F3D';
const PAID_GREEN = '#22C55E';
const CARD_INK = '#0C1010';

const cardPage = { padding: 0, backgroundColor: CARD_INK, color: '#FFFFFF', fontFamily: FONT_FAMILY } as const;

function boxStyle(rect: CardRect, extra: Record<string, string | number> = {}): PdfStyle {
  return { position: 'absolute', left: rect.x * CARD_WIDTH, top: rect.y * CARD_HEIGHT, width: rect.w * CARD_WIDTH, height: rect.h * CARD_HEIGHT, ...extra } as PdfStyle;
}

function artwork(path: string): ReactElement {
  return h(Image, { src: assetUrl(path), style: { position: 'absolute', left: 0, top: 0, width: CARD_WIDTH, height: CARD_HEIGHT } });
}

function cardRow(rect: CardRect, label: string, value: string): ReactElement {
  return V(
    boxStyle(rect, { justifyContent: 'flex-end', paddingBottom: 1.5 }),
    T({ fontSize: 3.8, fontWeight: 700, color: ACCENT, letterSpacing: 0.9 }, label),
    T({ fontSize: 7.2, fontWeight: 700, marginTop: 0.5 }, value),
  );
}

function cardFront(input: MemberCardPdfInput, options: PdfBuildOptions): ReactElement {
  const { member } = input;
  const withImages = options.includeImages !== false;
  const belt = member.type === 'karate' && member.belt ? BELTS.find((entry) => entry.key === member.belt) : undefined;
  const plan = member.package?.name ?? (member.type === 'karate' ? 'Karate' : 'Gym');

  const photo = boxStyle(FRONT.photo, { borderRadius: 4.5, overflow: 'hidden', backgroundColor: '#3A3A3A', alignItems: 'center', justifyContent: 'center' });
  const photoView =
    withImages && member.photo_url
      ? V(photo, h(Image, { src: member.photo_url, style: { width: '100%', height: '100%', objectFit: 'cover' } }))
      : V(photo, T({ fontSize: 17, fontWeight: 700, color: ACCENT }, initials(member.name)));

  const nameView = V(
    boxStyle(FRONT.name, { justifyContent: 'flex-end', paddingBottom: 1.5 }),
    T({ fontSize: 3.8, fontWeight: 700, color: ACCENT, letterSpacing: 0.9 }, 'MEMBER NAME'),
    input.nameImage
      ? h(Image, { src: input.nameImage, style: { width: FRONT.name.w * CARD_WIDTH, height: (FRONT.name.w * CARD_WIDTH) / 10.27, objectFit: 'contain', marginTop: 0.5 } })
      : T({ fontSize: 9.6, fontWeight: 700, marginTop: 0.5 }, member.name.toUpperCase()),
  );

  return h(
    Page,
    { key: 'front', size: [CARD_WIDTH, CARD_HEIGHT], style: cardPage },
    artwork(CARD_FRONT_IMAGE),
    V(boxStyle(FRONT.pill, { alignItems: 'center', justifyContent: 'center' }), T({ fontSize: 7.5, fontWeight: 700, color: CARD_INK, letterSpacing: 0.4 }, member.roll_no)),
    belt
      ? V(
          boxStyle(FRONT.chip, { alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: belt.color, borderWidth: 0.8, borderColor: '#E8E8E8' }),
          T({ fontSize: 4.6, fontWeight: 700, color: belt.ink, letterSpacing: 0.6 }, `${belt.label.toUpperCase()} BELT`),
        )
      : null,
    photoView,
    nameView,
    cardRow(FRONT.rowA, 'PLAN', plan),
    cardRow(FRONT.rowB, 'VALID TILL', member.expiry_date ? formatDate(member.expiry_date) : '-'),
  );
}

function cardBack(input: MemberCardPdfInput): ReactElement {
  const { member, feeGrid } = input;
  const showStatus = input.showFeeStatus !== false;

  const badges = showStatus
    ? feeGrid.months.map((cell, index) => {
        const rect = BACK.months[index];
        const style = {
          position: 'absolute',
          left: (rect.x + rect.w) * CARD_WIDTH - 5.5,
          top: rect.y * CARD_HEIGHT - 2,
          width: 8,
          height: 8,
          borderRadius: 4,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 0.7,
          borderColor: CARD_INK,
        } as const;
        if (cell.status === 'paid') {
          return V(
            [style, { backgroundColor: PAID_GREEN }],
            h(Svg, { viewBox: '0 0 24 24', style: { width: 4.6, height: 4.6 } }, h(Path, { d: 'M20 6 9 17l-5-5', stroke: CARD_INK, strokeWidth: 4.5, fill: 'none' })),
          );
        }
        const marks: Partial<Record<string, { bg: string; fg: string; text: string }>> = {
          partial: { bg: '#FFB020', fg: CARD_INK, text: 'P' },
          unpaid: { bg: '#FFFFFF', fg: '#FF1F3D', text: '!' },
          waived: { bg: '#8D8D87', fg: '#FFFFFF', text: 'W' },
        };
        const mark = marks[cell.status];
        return mark ? V([style, { backgroundColor: mark.bg }], T({ fontSize: 4.6, fontWeight: 700, color: mark.fg }, mark.text)) : null;
      })
    : [];

  return h(
    Page,
    { key: 'back', size: [CARD_WIDTH, CARD_HEIGHT], style: cardPage },
    artwork(CARD_BACK_IMAGE),
    V(boxStyle(BACK.pill, { alignItems: 'center', justifyContent: 'center' }), T({ fontSize: 7.5, fontWeight: 700, color: CARD_INK, letterSpacing: 0.5 }, `FEES ${feeGrid.year}`)),
    V(
      boxStyle(BACK.qr, { backgroundColor: '#FFFFFF', borderRadius: 4.5, padding: 2, alignItems: 'center', justifyContent: 'center' }),
      input.qrDataUrl ? h(Image, { src: input.qrDataUrl, style: { width: '100%', height: '100%', objectFit: 'contain' } }) : null,
    ),
    ...badges,
  );
}

export function buildMemberCardDocument(input: MemberCardPdfInput, options: PdfBuildOptions = {}): PdfDocument {
  return h(
    Document,
    {
      title: `Member card ${input.member.roll_no}`,
      author: input.gym.name,
      subject: 'Member card',
      creator: 'Gymora',
      producer: 'Gymora',
    },
    cardFront(input, options),
    cardBack(input),
  );
}

/**
 * Draws the member's name with the browser's own text engine and returns a transparent PNG (data URL).
 * Urdu and Arabic names need this: the PDF font has no such letters, the browser's fonts do.
 * Returns null when it cannot be drawn; the card then prints the name as plain text.
 */
export function renderNameImage(name: string): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const width = 1540;
    const height = 150;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;

    const rtl = /[\u0590-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(name);
    const text = rtl ? name.trim() : name.trim().toUpperCase();
    const family = '"Segoe UI", "Noto Sans Arabic", "Noto Nastaliq Urdu", Tahoma, system-ui, Arial, sans-serif';

    let size = 112;
    context.direction = rtl ? 'rtl' : 'ltr';
    context.font = `800 ${size}px ${family}`;
    while (size > 40 && context.measureText(text).width > width - 20) {
      size -= 6;
      context.font = `800 ${size}px ${family}`;
    }
    context.fillStyle = '#FFFFFF';
    context.textBaseline = 'middle';
    context.textAlign = rtl ? 'right' : 'left';
    context.fillText(text, rtl ? width - 10 : 10, height / 2 + 3);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

/* ------------------------------ Admission form (A4, two copies) ------------------------------ */

export interface AdmissionSlipPdfInput {
  gymName: string;
  gymPhone?: string | null;
  data: AdmissionSlipData;
}

const slipStyles = StyleSheet.create({
  page: { fontFamily: FONT_FAMILY, fontSize: 9, color: '#000000', backgroundColor: C.paper, padding: 22 },
  copy: { borderWidth: 1, borderColor: '#000000', padding: 12, height: 388 },
  head: { flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1.5, borderBottomColor: '#000000', paddingBottom: 6 },
  gym: { fontSize: 15, fontWeight: 700 },
  title: { fontSize: 11, fontWeight: 700, marginTop: 3, letterSpacing: 1 },
  badge: { borderWidth: 1, borderColor: '#000000', paddingHorizontal: 6, paddingVertical: 2, fontSize: 9, fontWeight: 700, letterSpacing: 1 },
  small: { fontSize: 8.5, marginTop: 2 },
  body: { flexDirection: 'row', marginTop: 9 },
  grid: { flexGrow: 1, flexShrink: 1 },
  row: { flexDirection: 'row', marginBottom: 6 },
  cell: { width: '50%', paddingRight: 10 },
  wide: { width: '100%', paddingRight: 10 },
  label: { fontSize: 7, fontWeight: 600, color: C.muted, letterSpacing: 0.8 },
  value: { fontSize: 9.5, fontWeight: 500, borderBottomWidth: 0.5, borderBottomColor: '#999999', paddingBottom: 1.5, marginTop: 1 },
  photoBox: { width: 78, height: 96, borderWidth: 1, borderColor: '#777777', borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
  photo: { width: 78, height: 96, objectFit: 'cover' },
  photoText: { fontSize: 8, color: '#777777', textAlign: 'center' },
  note: { fontSize: 8, marginTop: 6, lineHeight: 1.35 },
  signs: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 26 },
  sign: { width: '46%' },
  signLine: { borderTopWidth: 0.8, borderTopColor: '#000000', paddingTop: 2, fontSize: 8 },
  cut: { textAlign: 'center', fontSize: 8, color: '#777777', marginVertical: 8, letterSpacing: 1 },
});

function slipText(value: string | undefined | null): string {
  const text = (value ?? '').trim();
  return text || '-';
}

function slipDate(value: string): string {
  if (!value) return '-';
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function slipDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function slipCopyView(input: AdmissionSlipPdfInput, label: string, options: PdfBuildOptions): ReactElement {
  const { data } = input;
  const cell = (name: string, value: string): ReactElement =>
    V(slipStyles.cell, T(slipStyles.label, name.toUpperCase()), T(slipStyles.value, value));
  const row = (...cells: ReactElement[]): ReactElement => V(slipStyles.row, ...cells);
  const wideRow = (name: string, value: string): ReactElement =>
    V(slipStyles.row, V(slipStyles.wide, T(slipStyles.label, name.toUpperCase()), T(slipStyles.value, value)));

  const photo =
    options.includeImages !== false && data.photo
      ? h(Image, { src: data.photo, style: slipStyles.photo })
      : T(slipStyles.photoText, 'Paste photo\nhere');

  return V(
    slipStyles.copy,
    V(
      slipStyles.head,
      V(
        undefined,
        T(slipStyles.gym, input.gymName),
        input.gymPhone ? T(slipStyles.small, `Phone: ${input.gymPhone}`) : null,
        T(slipStyles.title, 'ADMISSION FORM'),
      ),
      V(
        { alignItems: 'flex-end' },
        T(slipStyles.badge, label.toUpperCase()),
        T(slipStyles.small, `Ref: ${data.ref}`),
        T(slipStyles.small, `Date: ${slipDateTime(data.submittedAt)}`),
      ),
    ),
    V(
      slipStyles.body,
      V(
        slipStyles.grid,
        row(cell('Full name', slipText(data.name)), cell('Programme', slipText(data.programme))),
        row(cell('Phone', slipText(data.phone)), cell('WhatsApp', slipText(data.whatsapp))),
        row(cell('Gender', slipText(data.gender)), cell('Date of birth', slipDate(data.dob))),
        row(cell('CNIC / B-Form', slipText(data.cnic)), cell('Parent / guardian', slipText(data.guardianName))),
        wideRow('Address', slipText(data.address)),
        row(cell('Emergency contact', slipText(data.emergencyName)), cell('Emergency phone', slipText(data.emergencyPhone))),
        row(cell('Package', slipText(data.packageName)), cell('Fee', slipText(data.feeText))),
        row(cell('Batch / timing', slipText(data.batchName)), cell('Preferred joining date', slipDate(data.joinDate))),
        wideRow('Medical note', slipText(data.medicalNote)),
      ),
      V(slipStyles.photoBox, photo),
    ),
    T(
      slipStyles.note,
      'I confirm that the details above are correct. I will follow the rules of the gym and the instructions of the coaches. Fees are paid at the front desk and a fee receipt is issued. This form is not a fee receipt.',
    ),
    V(
      slipStyles.signs,
      V(slipStyles.sign, T(slipStyles.signLine, 'Member / guardian signature and date')),
      V(slipStyles.sign, T(slipStyles.signLine, 'Gym representative signature and stamp')),
    ),
  );
}

export function buildAdmissionSlipDocument(input: AdmissionSlipPdfInput, options: PdfBuildOptions = {}): PdfDocument {
  return h(
    Document,
    { title: `Admission form ${input.data.ref}`, author: input.gymName, subject: 'Admission form', creator: 'Gymora', producer: 'Gymora' },
    h(
      Page,
      { size: 'A4', style: slipStyles.page, wrap: false },
      slipCopyView(input, 'Gym copy', options),
      T(slipStyles.cut, '- - - - - - - - - - - - - - - - - cut here - - - - - - - - - - - - - - - - -'),
      slipCopyView(input, 'Member copy', options),
    ),
  );
}

/* ------------------------------ Download helper ------------------------------ */

/** Turns a document into a PDF file. */
export async function renderPdfBlob(document: PdfDocument): Promise<Blob> {
  registerPdfFonts();
  return pdf(document).toBlob();
}

function safeFileName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._ -]+/g, '').trim().replace(/\s+/g, '-');
  const base = cleaned.length > 0 ? cleaned : 'document';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

/**
 * Builds the PDF in the browser and saves it. If a picture (logo or photo) cannot be loaded the file is built
 * again without pictures, so a broken image link never blocks a receipt or a report.
 * Throws only when the PDF cannot be built at all.
 */
export async function downloadPdf(build: PdfBuilder, fileName: string): Promise<void> {
  if (typeof window === 'undefined') throw new Error('downloadPdf only works in the browser.');

  let blob: Blob;
  try {
    blob = await renderPdfBlob(build({ includeImages: true }));
  } catch {
    blob = await renderPdfBlob(build({ includeImages: false }));
  }

  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a');
  link.href = url;
  link.download = safeFileName(fileName);
  link.rel = 'noopener';
  window.document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
