/**
 * Holidays for Venues > Holidays (no database). The list is the ERP's one holiday list: machines that need an
 * operator skip these days in Planning too. Each holiday is an Auto Cluster holiday (the institute's own closure) or a
 * national holiday.
 */
import { z } from "zod";

export const HOLIDAY_KINDS = ["AUTO_CLUSTER", "NATIONAL"] as const;
export type HolidayKind = (typeof HOLIDAY_KINDS)[number];

export const HOLIDAY_KIND: Record<HolidayKind, { label: string; plural: string; cls: string; dot: string }> = {
  AUTO_CLUSTER: { label: "Auto Cluster holiday", plural: "Auto Cluster holidays", cls: "bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950 dark:text-amber-100 dark:border-amber-800", dot: "bg-amber-500" },
  NATIONAL: { label: "National holiday", plural: "National holidays", cls: "bg-rose-100 text-rose-900 border-rose-200 dark:bg-rose-950 dark:text-rose-100 dark:border-rose-800", dot: "bg-rose-500" },
};

/** The days every Indian calendar marks as national holidays; used only for holidays whose type was never chosen. */
const NATIONAL_NAMES = /\b(republic day|independence day|gandhi jayanti|christmas)\b/i;

/** A holiday's type: the one chosen, else decided from its name. */
export function holidayKind(h: { kind: string | null; name: string }): HolidayKind {
  if (h.kind === "AUTO_CLUSTER" || h.kind === "NATIONAL") return h.kind;
  return NATIONAL_NAMES.test(h.name) ? "NATIONAL" : "AUTO_CLUSTER";
}

export const HOLIDAY_FILTERS = ["all", ...HOLIDAY_KINDS] as const;
export type HolidayFilter = (typeof HOLIDAY_FILTERS)[number];
export const isHolidayFilter = (v: string | null | undefined): v is HolidayFilter => !!v && (HOLIDAY_FILTERS as readonly string[]).includes(v);

export const holidaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Please choose the date."),
  name: z.string().trim().min(1, "Please enter the holiday name, e.g. Diwali.").max(80, "Keep the name under 80 characters."),
  kind: z.enum(HOLIDAY_KINDS, { message: "Choose Auto Cluster holiday or National holiday." }),
});
export type HolidayInput = z.input<typeof holidaySchema>;
