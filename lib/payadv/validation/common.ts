/**
 * Building blocks shared by the Payment Desk validation schemas (zod 4). The schemas are shared by the
 * browser (react-hook-form) and the server, so validation can never drift between them.
 */
import { z } from "zod";
import { GSTIN_REGEX } from "../../india";

export const GSTIN_RE = GSTIN_REGEX;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const PHONE_RE = /^(\+91)?[6-9]\d{9}$/;
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * "Today" for date rules (an IST YYYY-MM-DD). Pass the date itself on the server, where it is known once
 * per request, or a function in the browser, where a form can stay open past midnight. Nothing in this
 * module reads the clock.
 */
export type TodaySource = string | (() => string);

export function resolveToday(today: TodaySource): string {
  return typeof today === "function" ? today() : today;
}

/** Trims a string; converts blank strings to undefined so they store as NULL. */
export function optionalTrimmed() {
  return z
    .string()
    .trim()
    .transform((v) => (v === "" ? undefined : v))
    .optional();
}

export function requiredTrimmed(message: string) {
  return z.string().trim().min(1, message);
}

/** YYYY-MM-DD date-only string, not in the future (compared to today). */
export function pastOrTodayDateString(message: string, today: TodaySource) {
  return z
    .string()
    .regex(ISO_DATE_RE, "Enter a valid date")
    .refine((v) => v <= resolveToday(today), message);
}

/**
 * Same "trim / empty-to-undefined first, THEN validate format" ordering as optionalTrimmed's .pipe()
 * uses for the phone, GSTIN and IFSC fields. Validating the regex before the empty-string transform
 * would fail on "", which matters: a date input that is conditionally hidden still gets registered by
 * react-hook-form with its native default of "", and that stale "" would block submission with no
 * visible error anywhere, since the field showing it is gone from the page.
 */
export function optionalDateString() {
  return optionalTrimmed().pipe(z.string().regex(ISO_DATE_RE, "Enter a valid date").optional());
}

/**
 * Same reasoning for a conditionally hidden numeric field: react-hook-form's `valueAsNumber: true`
 * turns an untouched, stale "" into NaN, which `z.number().optional()` does NOT forgive (only
 * `undefined` satisfies `.optional()`).
 */
export function optionalNumber(message: string) {
  return z.preprocess((v) => (typeof v === "number" && Number.isNaN(v) ? undefined : v), z.number().multipleOf(0.01, message).optional());
}

/** Mirrors pastOrTodayDateString's future-date check, for fields that are only conditionally required (so the check has to run inside superRefine). */
export function isFutureDateString(value: string, today: string): boolean {
  return value > today;
}

export const paymentModeSchema = z.enum(["NEFT", "CASH"]);
export type PaymentMode = z.infer<typeof paymentModeSchema>;

/** Sums currency using paise to avoid floating-point drift. */
export function calculateCashVoucherTotal(items: Array<{ amount: number }>): number {
  return items.reduce((total, item) => total + Math.round(item.amount * 100), 0) / 100;
}

/** Trims, uppercases and drops a blank optional code (GSTIN, IFSC) before the format check, so lowercase or space-padded input passes. */
export function optionalCode(pattern: RegExp, message: string) {
  return z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toUpperCase() : (value ?? "")),
    z.union([z.literal(""), z.string().regex(pattern, message)]),
  );
}
