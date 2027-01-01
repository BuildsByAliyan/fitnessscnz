'use client';

import {
  useMemo,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpRight, ChevronLeft, ChevronRight, ChevronsUpDown, Inbox, SearchX } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { t } from '@/constants/translations';

/* ------------------------------ Types ------------------------------ */

export type SortDirection = 'asc' | 'desc';
export type SortValue = string | number | boolean | Date | null | undefined;

export interface SortState {
  key: string;
  direction: SortDirection;
}

export interface TableColumn<T> {
  /** Unique id of the column. Also the key used for sorting. */
  key: string;
  header: string;
  /** Renders the cell. */
  cell: (row: T, index: number) => ReactNode;
  /** Makes the header sortable (client-side). Returns the value rows are compared by. */
  sortValue?: (row: T) => SortValue;
  /** Marks the header sortable when sorting is done by the server (`sort` + `onSortChange`) and there is no sortValue. */
  sortable?: boolean;
  align?: 'start' | 'center' | 'end';
  /** JetBrains Mono with tabular numbers: roll numbers, receipt numbers, times, durations, money. */
  mono?: boolean;
  /** Tailwind width / min-width classes for the column, e.g. "w-40". */
  className?: string;
  /** Mobile card: this column becomes the card title (photo + name). Use on one column. */
  primary?: boolean;
  /** Mobile card: skip this column. */
  hideOnMobile?: boolean;
  /** Mobile card: label shown beside the value. Defaults to the header. */
  mobileLabel?: string;
}

/** Server-driven pagination. Leave `pagination` out and use `pageSize` for client-side paging. */
export interface TablePagination {
  /** 1-based page number. */
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}

export interface TableProps<T> {
  columns: readonly TableColumn<T>[];
  rows: readonly T[];
  getRowId: (row: T) => string;
  loading?: boolean;
  /** Message of a failed load. Shows the error state with a retry button. */
  error?: string | null;
  onRetry?: () => void;
  /** Rows shown by the skeleton while loading. Default 6. */
  skeletonRows?: number;
  /** Empty state texts. Defaults come from the dictionary. */
  emptyTitle?: string;
  emptyHint?: string;
  emptyAction?: ReactNode;
  /** True when search or filters are active: the empty state says "no results" instead of "nothing here yet". */
  filtered?: boolean;
  /** Client-side paging. Ignored when `pagination` is given. */
  pageSize?: number;
  pagination?: TablePagination;
  /** Controlled sorting (server-side). Without it the table sorts the rows it has. */
  sort?: SortState | null;
  onSortChange?: (sort: SortState | null) => void;
  defaultSort?: SortState | null;
  onRowClick?: (row: T) => void;
  /** Accessible name of the table. */
  caption: string;
  /** Phones: stacked cards (default) or a horizontally scrolling table. */
  mobileMode?: 'cards' | 'scroll';
  /** Tailwind max-height of the scrolling area (keeps the header sticky). Default 70vh. */
  maxHeightClass?: string;
  className?: string;
}

/* ------------------------------ Texts missing from the dictionary ------------------------------ */

const TABLE_TEXT = {
  showing: 'Showing {from}-{to} of {total}',
  page: 'Page {page} of {pages}',
  sortedAscending: 'sorted ascending',
  sortedDescending: 'sorted descending',
  sortBy: 'Sort by {column}',
  pagination: 'Table pages',
} as const;

function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

/* ------------------------------ Helpers ------------------------------ */

const MD_QUERY = '(min-width: 768px)';

function subscribeMd(onChange: () => void): () => void {
  const list = window.matchMedia(MD_QUERY);
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

/** True from the Tailwind `md` breakpoint up. The server and first paint use the desktop table. */
function useIsMdUp(): boolean {
  return useSyncExternalStore(
    subscribeMd,
    () => window.matchMedia(MD_QUERY).matches,
    () => true,
  );
}

function toComparable(value: SortValue): string | number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value;
}

function compareValues(a: SortValue, b: SortValue): number {
  const left = toComparable(a);
  const right = toComparable(b);
  if (left === right) return 0;
  if (left === null) return 1; // empty values always go last
  if (right === null) return -1;
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  return String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: 'base' });
}

/** Page numbers to show: always first and last, with a window around the current page and gaps as null. */
function pageWindow(current: number, pages: number): Array<number | null> {
  if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1);
  const set = new Set<number>([1, pages, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((n) => set.add(n));
  if (current >= pages - 2) [pages - 1, pages - 2, pages - 3].forEach((n) => set.add(n));
  const sorted = Array.from(set)
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b);
  const result: Array<number | null> = [];
  sorted.forEach((n, index) => {
    const previous = sorted[index - 1];
    if (previous !== undefined && n - previous > 1) result.push(null);
    result.push(n);
  });
  return result;
}

/** Shimmer in fixed dark tones, because the table is always a dark panel (also inside the light theme). */
const SKELETON_BAR =
  'animate-shimmer bg-[length:200%_100%] bg-[linear-gradient(90deg,#222222_0%,#333331_50%,#222222_100%)]';

/** Round arrow shown on clickable rows and cards, like the arrow chips in the reference. */
function RowArrow({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-9 items-center justify-center rounded-full bg-accent text-accent-ink transition-transform duration-300 ease-out-expo',
        className,
      )}
    >
      <ArrowUpRight className="size-4" />
    </span>
  );
}

const ALIGN_CLASS = { start: 'text-start', center: 'text-center', end: 'text-end' } as const;

/* ------------------------------ Table ------------------------------ */

/**
 * Data table: dark rows, sticky header, sortable columns, skeleton loading, empty and error states,
 * pagination (client or server) and stacked cards on phones.
 */
export function Table<T>({
  columns,
  rows,
  getRowId,
  loading = false,
  error = null,
  onRetry,
  skeletonRows = 6,
  emptyTitle,
  emptyHint,
  emptyAction,
  filtered = false,
  pageSize,
  pagination,
  sort: controlledSort,
  onSortChange,
  defaultSort = null,
  onRowClick,
  caption,
  mobileMode = 'cards',
  maxHeightClass = 'max-h-[70vh]',
  className,
}: TableProps<T>) {
  const text = TABLE_TEXT;
  const reduceMotion = useReducedMotion();
  const isMdUp = useIsMdUp();
  const [internalSort, setInternalSort] = useState<SortState | null>(defaultSort);
  const [clientPage, setClientPage] = useState(1);

  const sortControlled = controlledSort !== undefined;
  const sort = sortControlled ? controlledSort : internalSort;
  const serverSorted = sortControlled && onSortChange !== undefined;

  /* Sorting: server-driven tables keep the order they are given. */
  const sortedRows = useMemo<readonly T[]>(() => {
    if (!sort || serverSorted) return rows;
    const column = columns.find((item) => item.key === sort.key);
    const getValue = column?.sortValue;
    if (!getValue) return rows;
    const factor = sort.direction === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const left = getValue(a);
      const right = getValue(b);
      // Empty values stay last in both directions.
      if ((left === null || left === undefined) !== (right === null || right === undefined)) return compareValues(left, right);
      return compareValues(left, right) * factor;
    });
  }, [rows, columns, sort, serverSorted]);

  /* Paging */
  const serverPaged = pagination !== undefined;
  const effectivePageSize = pagination?.pageSize ?? pageSize ?? 0;
  const total = pagination?.total ?? sortedRows.length;
  const pages = effectivePageSize > 0 ? Math.max(1, Math.ceil(total / effectivePageSize)) : 1;
  const currentPage = Math.min(pagination?.page ?? clientPage, pages);

  const visibleRows = useMemo<readonly T[]>(() => {
    if (serverPaged || effectivePageSize <= 0) return sortedRows;
    const start = (currentPage - 1) * effectivePageSize;
    return sortedRows.slice(start, start + effectivePageSize);
  }, [sortedRows, serverPaged, effectivePageSize, currentPage]);

  const goToPage = (page: number): void => {
    const next = Math.min(Math.max(1, page), pages);
    if (serverPaged) pagination.onPageChange(next);
    else setClientPage(next);
  };

  const isSortable = (column: TableColumn<T>): boolean => column.sortable ?? Boolean(column.sortValue);

  const toggleSort = (column: TableColumn<T>): void => {
    if (!isSortable(column)) return;
    let next: SortState | null;
    if (!sort || sort.key !== column.key) next = { key: column.key, direction: 'asc' };
    else if (sort.direction === 'asc') next = { key: column.key, direction: 'desc' };
    else next = null;
    if (!sortControlled) setInternalSort(next);
    onSortChange?.(next);
    if (!serverPaged) setClientPage(1);
  };

  const showError = Boolean(error) && !loading;
  const showEmpty = !loading && !showError && total === 0;
  const showRows = !loading && !showError && visibleRows.length > 0;
  const useCards = mobileMode === 'cards' && !isMdUp;
  const showPager = showRows && effectivePageSize > 0 && total > effectivePageSize;

  const from = total === 0 ? 0 : (currentPage - 1) * effectivePageSize + 1;
  const to = Math.min(total, currentPage * effectivePageSize);

  const handleRowKey = (event: ReactKeyboardEvent<HTMLElement>, row: T): void => {
    if (!onRowClick) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onRowClick(row);
    }
  };

  /* ------------------------------ States ------------------------------ */

  const stateBox = (children: ReactNode): ReactNode => (
    <div className="flex flex-col items-center justify-center gap-4 px-6 py-16 text-center" role="status">
      {children}
    </div>
  );

  let body: ReactNode;

  if (loading) {
    body = useCards ? (
      <ul className="flex flex-col gap-3 p-3" aria-busy="true" aria-label={t('states.loading')}>
        {Array.from({ length: skeletonRows }, (_, index) => (
          <li key={index} className={cn(SKELETON_BAR, 'h-32 rounded-3xl')} />
        ))}
      </ul>
    ) : (
      <table className="w-full border-separate border-spacing-y-1" aria-busy="true">
        <caption className="sr-only">{`${caption} - ${t('states.loading')}`}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={cn('sticky top-0 z-10 bg-soft-black px-5 py-3 text-start text-xs font-semibold uppercase tracking-wider text-muted', column.className)}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: skeletonRows }, (_, row) => (
            <tr key={row}>
              {columns.map((column, index) => (
                <td key={column.key} className="px-5 py-4">
                  <div className={cn(SKELETON_BAR, 'h-5 rounded-full', index === 0 ? 'w-3/4' : 'w-1/2')} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  } else if (showError) {
    body = stateBox(
      <>
        <span className="flex size-20 items-center justify-center rounded-full bg-dark-gray text-danger" aria-hidden="true">
          <AlertTriangle className="size-7" />
        </span>
        <div>
          <p className="text-xl font-semibold tracking-display text-text">{t('states.error')}</p>
          <p className="mt-1 max-w-sm text-sm text-muted">{error || t('states.errorHint')}</p>
        </div>
        {onRetry && (
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {t('actions.retry')}
          </Button>
        )}
      </>,
    );
  } else if (showEmpty) {
    const Icon = filtered ? SearchX : Inbox;
    body = stateBox(
      <>
        <span className="relative flex size-24 items-center justify-center" aria-hidden="true">
          <span className="absolute inset-0 rounded-full border border-dashed border-white/20" />
          <span className="absolute inset-3 rounded-full bg-dark-gray" />
          <Icon className="relative size-8 text-accent" />
        </span>
        <div>
          <p className="text-xl font-semibold tracking-display text-text">{emptyTitle ?? t(filtered ? 'states.noResults' : 'states.empty')}</p>
          <p className="mt-1 max-w-sm text-sm text-muted">{emptyHint ?? t(filtered ? 'states.noResultsHint' : 'states.emptyHint')}</p>
        </div>
        {emptyAction}
      </>,
    );
  } else if (useCards) {
    const primary = columns.find((column) => column.primary);
    const details = columns.filter((column) => column !== primary && !column.hideOnMobile);
    body = (
      <ul className="flex flex-col gap-3 p-3">
        {visibleRows.map((row, rowIndex) => (
          <motion.li
            key={getRowId(row)}
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: Math.min(rowIndex, 8) * 0.04, ease: [0.22, 1, 0.36, 1] }}
            className={cn(
              'group relative rounded-3xl bg-dark-gray p-5 transition-transform duration-300 ease-out-expo',
              onRowClick && 'cursor-pointer active:scale-[0.98]',
            )}
            tabIndex={onRowClick ? 0 : undefined}
            role={onRowClick ? 'button' : undefined}
            onClick={onRowClick ? () => onRowClick(row) : undefined}
            onKeyDown={onRowClick ? (event) => handleRowKey(event, row) : undefined}
          >
            {(primary || onRowClick) && (
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="min-w-0 text-lg font-semibold tracking-display text-text">{primary?.cell(row, rowIndex)}</div>
                {onRowClick && <RowArrow />}
              </div>
            )}
            <dl className="grid grid-cols-1 gap-2.5">
              {details.map((column) => (
                <div key={column.key} className="flex items-center justify-between gap-4 text-sm">
                  <dt className="shrink-0 text-[13px] text-muted">{column.mobileLabel ?? column.header}</dt>
                  <dd className={cn('min-w-0 text-end text-text', column.mono && 'font-mono tabular-nums')}>{column.cell(row, rowIndex)}</dd>
                </div>
              ))}
            </dl>
          </motion.li>
        ))}
      </ul>
    );
  } else {
    body = (
      <table className="w-full border-separate border-spacing-y-1 text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => {
              const sortable = isSortable(column);
              const active = sort?.key === column.key ? sort.direction : null;
              const ariaSort = active === 'asc' ? 'ascending' : active === 'desc' ? 'descending' : sortable ? 'none' : undefined;
              const align = ALIGN_CLASS[column.align ?? 'start'];
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={ariaSort}
                  className={cn(
                    'sticky top-0 z-10 bg-soft-black px-5 py-3 text-xs font-semibold uppercase tracking-wider text-muted',
                    align,
                    column.className,
                  )}
                >
                  {sortable ? (
                    <button suppressHydrationWarning
                      type="button"
                      onClick={() => toggleSort(column)}
                      aria-label={`${fill(text.sortBy, { column: column.header })}${active ? `, ${active === 'asc' ? text.sortedAscending : text.sortedDescending}` : ''}`}
                      className={cn(
                        'group -mx-2 inline-flex items-center gap-1.5 rounded-full px-2 py-1 uppercase tracking-wider transition-colors duration-200 hover:text-text',
                        active && 'text-text',
                        column.align === 'end' && 'flex-row-reverse',
                      )}
                    >
                      <span>{column.header}</span>
                      {active === 'asc' ? (
                        <ArrowUp className="size-3.5 text-accent" aria-hidden="true" />
                      ) : active === 'desc' ? (
                        <ArrowDown className="size-3.5 text-accent" aria-hidden="true" />
                      ) : (
                        <ChevronsUpDown className="size-3.5 opacity-50 group-hover:opacity-100" aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
            {onRowClick && <th scope="col" className="sticky top-0 z-10 w-16 bg-soft-black" aria-label="" />}
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row, rowIndex) => (
            <motion.tr
              key={getRowId(row)}
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: Math.min(rowIndex, 10) * 0.03, ease: [0.22, 1, 0.36, 1] }}
              className={cn('group', onRowClick && 'cursor-pointer')}
              tabIndex={onRowClick ? 0 : undefined}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              onKeyDown={onRowClick ? (event) => handleRowKey(event, row) : undefined}
            >
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={cn(
                    'px-5 py-3.5 text-text transition-colors duration-200 first:rounded-s-2xl group-hover:bg-dark-gray group-focus-visible:bg-dark-gray',
                    !onRowClick && 'last:rounded-e-2xl',
                    ALIGN_CLASS[column.align ?? 'start'],
                    column.mono && 'font-mono tabular-nums',
                    column.className,
                  )}
                >
                  {column.cell(row, rowIndex)}
                </td>
              ))}
              {onRowClick && (
                <td className="rounded-e-2xl px-3 py-3.5 text-end transition-colors duration-200 group-hover:bg-dark-gray group-focus-visible:bg-dark-gray">
                  <RowArrow className="ms-auto scale-75 opacity-0 group-hover:scale-100 group-hover:opacity-100 group-focus-visible:scale-100 group-focus-visible:opacity-100" />
                </td>
              )}
            </motion.tr>
          ))}
        </tbody>
      </table>
    );
  }

  /* ------------------------------ Render ------------------------------ */

  return (
    <div className={cn('surface-dark overflow-hidden rounded-container border border-white/10 bg-soft-black text-text', className)}>
      <div className={cn('overflow-auto p-2 sm:p-3', maxHeightClass)} data-lenis-prevent>
        {body}
      </div>

      {showPager && (
        <nav
          aria-label={text.pagination}
          className="flex flex-col items-center justify-between gap-3 border-t border-white/10 px-5 py-4 sm:flex-row"
        >
          <p className="text-sm text-muted" aria-live="polite">
            {fill(text.showing, { from, to, total })}
          </p>

          <div className="flex items-center gap-2">
            <button suppressHydrationWarning
              type="button"
              aria-label={t('actions.previous')}
              disabled={currentPage <= 1}
              onClick={() => goToPage(currentPage - 1)}
              className="flex size-11 items-center justify-center rounded-full border border-white/30 sm:size-10 text-text transition-colors duration-200 hover:border-accent hover:text-accent disabled:pointer-events-none disabled:opacity-35"
            >
              <ChevronLeft className="size-5" aria-hidden="true" />
            </button>

            <ul className="hidden items-center gap-1 sm:flex">
              {pageWindow(currentPage, pages).map((page, index) =>
                page === null ? (
                  <li key={`gap-${index}`} className="px-1 text-muted" aria-hidden="true">
                    ...
                  </li>
                ) : (
                  <li key={page}>
                    <button suppressHydrationWarning
                      type="button"
                      onClick={() => goToPage(page)}
                      aria-label={fill(text.page, { page, pages })}
                      aria-current={page === currentPage ? 'page' : undefined}
                      className={cn(
                        'size-10 rounded-full font-mono text-sm tabular-nums transition-colors duration-200',
                        page === currentPage ? 'bg-accent font-semibold text-accent-ink' : 'text-muted hover:bg-white/10 hover:text-text',
                      )}
                    >
                      {page}
                    </button>
                  </li>
                ),
              )}
            </ul>
            <span className="px-2 text-sm text-muted sm:hidden">{fill(text.page, { page: currentPage, pages })}</span>

            <button suppressHydrationWarning
              type="button"
              aria-label={t('actions.next')}
              disabled={currentPage >= pages}
              onClick={() => goToPage(currentPage + 1)}
              className="flex size-11 items-center justify-center rounded-full bg-white text-near-black sm:size-10 transition-colors duration-200 hover:bg-accent disabled:pointer-events-none disabled:opacity-35"
            >
              <ChevronRight className="size-5" aria-hidden="true" />
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}
