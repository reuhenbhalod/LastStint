// The admin pages' shared layout (docs/admin-tracking-spec.md T5): one page header, sections as
// cards, stat tiles, tables and a small bar chart, so every tab has the same headings, spacing
// and cards and works at phone width. Notice.tsx re-exports Tile and Heading for older imports.

import type { ReactNode } from 'react';

/** Every admin page's outer wrapper: a column with one gap. */
export const PAGE = 'flex flex-col gap-5';

/** The page's only h1, an optional muted line under it, and actions on the right. */
export function PageHeader({
  title,
  sub,
  right,
}: {
  title: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="disp m-0 text-[22px] leading-none">{title}</h1>
        {sub && <p className="m-0 max-w-3xl text-[13px] text-[var(--muted)]">{sub}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

/** One block of a page: a card with an h2 (optional), actions on the right, then its content. */
export function Section({
  title,
  sub,
  right,
  children,
  label,
  className = '',
}: {
  title?: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
  children?: ReactNode;
  /** The region's name when it has no title. */
  label?: string;
  className?: string;
}) {
  return (
    <section className={`card flex min-w-0 flex-col gap-3 ${className}`} aria-label={label}>
      {(title || right) && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          {title && <h2 className="m-0 text-[16px] font-semibold leading-tight">{title}</h2>}
          {right && (
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{right}</div>
          )}
        </div>
      )}
      {sub && <p className="m-0 -mt-1 text-[13px] text-[var(--muted)]">{sub}</p>}
      {children}
    </section>
  );
}

/** A section heading outside a card (the older layout's h2; kept for pages that group cards). */
export function Heading({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="m-0 text-[16px] font-semibold leading-tight">{children}</h2>
      {right}
    </div>
  );
}

/** A grid of tiles: 2 across on a phone, 3 from sm, 4 from lg (or `cols` from sm). */
export function StatGrid({ children, cols }: { children: ReactNode; cols?: 4 | 5 }) {
  const wide = cols === 5 ? 'sm:grid-cols-3 lg:grid-cols-5' : 'sm:grid-cols-3 lg:grid-cols-4';
  return <dl className={`m-0 grid grid-cols-2 gap-3 ${wide}`}>{children}</dl>;
}

/** One number: `div > dt + dd` (the e2e tile helper reads the dd), with an optional sub line. */
export function Tile({
  label,
  value,
  warn,
  sub,
  small,
}: {
  label: string;
  value: ReactNode;
  warn?: boolean;
  sub?: ReactNode;
  /** A name rather than a number: body text, not the display face. */
  small?: boolean;
}) {
  return (
    <div
      className={`flex min-w-0 flex-col gap-1 rounded-lg border bg-[var(--card-2)] px-3 py-2.5 ${warn ? 'border-[var(--flag)]' : 'border-[var(--rule)]'}`}
    >
      <dt className="text-[12px] text-[var(--muted)]">{label}</dt>
      <dd
        className={`m-0 break-words ${small ? 'text-[15px] font-semibold leading-snug' : 'disp text-[22px] leading-tight'} ${warn ? 'text-[var(--flag)]' : ''}`}
      >
        {value}
      </dd>
      {sub && <span className="text-[12px] text-[var(--muted)]">{sub}</span>}
    </div>
  );
}

/** The muted line a page shows while it loads. */
export function Loading({ text = 'Loading…' }: { text?: string }) {
  return <p className="m-0 text-[14px] text-[var(--muted)]">{text}</p>;
}

/** The muted line for an empty list. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="m-0 text-[14px] text-[var(--muted)]">{children}</p>;
}

/**
 * A table. The first column and the `text` columns (names, calls) are left-aligned and keep a
 * readable width, so on a phone the table scrolls sideways inside its border instead of
 * crushing them; the rest are numbers, right-aligned.
 */
export function DataTable({
  head,
  rows,
  text = [],
  empty = 'None yet.',
  caption,
}: {
  head: ReactNode[];
  rows: ReactNode[][];
  text?: number[];
  empty?: ReactNode;
  caption?: string;
}) {
  if (rows.length === 0) return <Empty>{empty}</Empty>;
  const align = (i: number) =>
    i === 0 ? 'whitespace-nowrap' : text.includes(i) ? 'min-w-[11rem]' : 'text-right tabular-nums';
  return (
    <div className="overflow-x-auto rounded-lg border border-[var(--rule)]">
      <table className="w-full text-left text-[13px]">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="text-[var(--muted)]">
          <tr className="border-b border-[var(--rule)]">
            {head.map((h, i) => (
              <th
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed header row
                key={i}
                className={`whitespace-nowrap px-3 py-2 font-semibold ${i > 0 && !text.includes(i) ? 'text-right' : ''}`}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, k) => (
            // Rows are fixed for one response; the index is a stable key here.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <tr key={k} className="border-b border-[var(--rule)] last:border-b-0">
              {r.map((cell, i) => (
                <td
                  // biome-ignore lint/suspicious/noArrayIndexKey: cells of a fixed row
                  key={i}
                  className={`px-3 py-2 ${align(i)}`}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface BarSeries {
  key: string;
  label: string;
  color: string;
}

/**
 * A small bar chart (no chart library): one bar per item, stacked by series, each bar's title
 * giving its label and numbers. Under it, `<details>` with the same numbers as a table.
 */
export function Bars({
  data,
  series,
  label,
  table,
}: {
  data: Array<{ label: string; short: string; values: Record<string, number> }>;
  series: BarSeries[];
  label: string;
  table: { head: string[]; rows: ReactNode[][] };
}) {
  const totals = data.map((d) => series.reduce((t, s) => t + (d.values[s.key] ?? 0), 0));
  const max = Math.max(1, ...totals);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[var(--muted)]">
        {series.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ background: s.color }}
            />
            {s.label}
          </span>
        ))}
        <span className="ml-auto tabular-nums">Highest day: {Math.max(0, ...totals)}</span>
      </div>
      <div
        role="img"
        aria-label={label}
        className="flex h-32 items-end gap-[2px] border-b border-[var(--rule)] sm:gap-1"
      >
        {data.map((d, i) => (
          <div
            key={d.label}
            title={`${d.label}: ${series.map((s) => `${d.values[s.key] ?? 0} ${s.label.toLowerCase()}`).join(', ')}`}
            className="flex h-full min-w-0 flex-1 flex-col-reverse"
          >
            {series.map((s) => {
              const v = d.values[s.key] ?? 0;
              return v > 0 ? (
                <div
                  key={s.key}
                  style={{ height: `${(v / max) * 100}%`, background: s.color }}
                  className="w-full first:rounded-b-none last:rounded-t-sm"
                />
              ) : null;
            })}
            {totals[i] === 0 && <div className="h-px w-full bg-[var(--rule)]" />}
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-[var(--muted)] tabular-nums">
        <span>{data[0]?.short}</span>
        <span>{data.at(-1)?.short}</span>
      </div>
      <details className="group">
        <summary className="cursor-pointer text-[13px] font-semibold text-[var(--muted)] hover:text-[var(--ink)]">
          Show as a table
        </summary>
        <div className="mt-2">
          <DataTable head={table.head} rows={table.rows} />
        </div>
      </details>
    </div>
  );
}
