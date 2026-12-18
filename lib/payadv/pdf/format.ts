import Decimal from "decimal.js";

/** India time, the zone every printed date is shown in. */
const IST_TIME_ZONE = "Asia/Kolkata";

/** Formats a PostgreSQL `date` value (YYYY-MM-DD) as DD/MM/YYYY without converting it through a timezone. */
export function formatDateOnly(value: string | null | undefined): string {
  if (!value) return "-";
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return value;
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

/** Formats a timestamp as DD/MM/YYYY in India time. */
export function formatIstDate(value: Date | string | null | undefined): string {
  if (!value) return "-";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(value instanceof Date ? value : new Date(value));
}

/** "1,23,456.00" (Indian grouping, at least two decimals). Empty for null/undefined. */
export function formatAmount(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  return Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2 });
}

/** Refund request amounts: "Rs. 1,180.30". */
export function rupees(value: string): string {
  return `Rs. ${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Sum of money strings, exact (decimal arithmetic, not floats), as a 2-decimal string. */
export function sumAmounts(amounts: string[]): string {
  let total = new Decimal(0);
  for (const amount of amounts) {
    try {
      total = total.plus(new Decimal(amount));
    } catch {
      // A value that is not a number adds nothing (the original printed NaN here).
    }
  }
  return total.toFixed(2);
}

/** Dates and timestamps cross into the documents as ISO strings (serialisable). */
export function toIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  return value instanceof Date ? value.toISOString() : value;
}
