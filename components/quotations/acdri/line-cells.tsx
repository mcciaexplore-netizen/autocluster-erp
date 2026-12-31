import { cn } from "@/lib/utils";

/**
 * The lines of the quotation form: one table on a computer (from 1280 px), a card for each line on a phone or tablet. It is one set of boxes laid out
 * two ways, so what is typed never depends on the width of the window.
 */
const COLUMNS = "xl:grid-cols-[1rem_minmax(7rem,1.4fr)_minmax(6.5rem,1.1fr)_4.75rem_4rem_3.5rem_4.75rem_2.75rem_5rem_7.25rem_5.25rem_1.5rem]";
/** The table never gets narrower than this; a narrower window scrolls the table, not the page. */
const TABLE = "xl:min-w-[57rem]";

/** A box of a line: full size on a card, small in the table. */
export const LINE_INPUT = "xl:h-9 xl:rounded-lg xl:px-1.5 xl:py-1 xl:text-sm";

const HEADS: readonly [string, boolean][] = [["", false], ["Test details", false], ["Facility", false], ["HSN/SAC", false], ["Unit", false], ["Qty", true], ["Rate (₹)", true], ["Disc %", true], ["Vendor cost", true], ["ACDRI adds", false], ["Amount (₹)", true], ["", false]];

export function LineTable({ children }: { children: React.ReactNode }) {
  return (
    <div className="xl:overflow-x-auto xl:rounded-xl xl:border">
      {/* On a card every box has its own label, and in the table the same labels are kept for screen readers. */}
      <div aria-hidden className={cn("hidden items-end gap-1 border-b bg-muted/50 px-2 py-2 text-xs font-semibold text-muted-foreground xl:grid", COLUMNS, TABLE)}>
        {HEADS.map(([h, right], i) => (
          <span key={i} className={right ? "text-right" : undefined}>
            {h}
          </span>
        ))}
      </div>
      <ol className={cn("flex flex-col gap-4 xl:gap-0 xl:divide-y", TABLE)}>{children}</ol>
    </div>
  );
}

export function LineRow({ children }: { children: React.ReactNode }) {
  return <li className={cn("grid gap-3 rounded-xl border p-3 sm:grid-cols-2 xl:items-start xl:gap-1 xl:rounded-none xl:border-0 xl:p-2", COLUMNS)}>{children}</li>;
}

/** One box with its label (a column heading in the table). `as`: a plain element when what is inside is not one box. */
export function LineCell({ label, className, as: Tag = "label", children }: { label: string; className?: string; as?: "label" | "div"; children: React.ReactNode }) {
  return (
    <Tag className={cn("flex min-w-0 flex-col gap-1.5 text-base font-medium xl:gap-0 xl:text-sm xl:font-normal", className)}>
      <span className="xl:sr-only">{label}</span>
      {children}
    </Tag>
  );
}

/** A value that is worked out or locked, shown in the place of a box. */
export function LineValue({ children, right = false }: { children: React.ReactNode; right?: boolean }) {
  return <span className={cn("flex min-h-11 items-center rounded-xl bg-secondary px-3.5 tabular-nums wrap-anywhere xl:min-h-9 xl:rounded-lg xl:px-1.5", right && "xl:justify-end")}>{children}</span>;
}

/** What is said about a line, under it. */
export const LineNotes = ({ children }: { children: React.ReactNode }) => <div className="sm:col-span-full xl:pl-5">{children}</div>;
