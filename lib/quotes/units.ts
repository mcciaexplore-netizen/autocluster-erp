/**
 * The unit each facility line of an ACDRI quotation is charged in (Issues #111 and #114): per hour, per sample, per cc, per hour (up to
 * 3 samples), per day, per kg, per month, per full chamber, and per hour per sample. The codes are the Rate Card's own (services.unit_type),
 * so a facility's unit can be filled from its Rate Card line. A line saved before this (no unit) was charged per hour.
 * Plain functions: safe in the browser, the server and the tests.
 */
import type { UnitType } from "@/lib/pricing";

/** PER_JOB is only for outsourced work priced from an approved PCS (one price for the whole job); it is not offered for a facility or the Rate Card. */
export type QuoteUnitCode = UnitType | "PER_JOB";

export interface QuoteUnit {
  code: QuoteUnitCode;
  /** After the rate: "per hour". */
  per: string;
  /** The word beside a quantity: "8 hours". */
  qtyWord: string;
  /** The heading of the quantity column when every line has this unit. */
  qtyHeader: string;
  /** The label over the quantity box on the form. */
  qtyBox: string;
  /** The unit of measure on the sales order and the invoice made from the quotation. */
  uom: string;
  /** The quantity is made of two numbers on the form (hours and samples) and is their product. */
  twoBoxes?: boolean;
}

export const QUOTE_UNITS: Record<QuoteUnitCode, QuoteUnit> = {
  PER_HOUR: { code: "PER_HOUR", per: "per hour", qtyWord: "hours", qtyHeader: "Number of hours", qtyBox: "Hours", uom: "Hours" },
  PER_SAMPLE: { code: "PER_SAMPLE", per: "per sample", qtyWord: "samples", qtyHeader: "Number of samples", qtyBox: "Samples", uom: "Samples" },
  PER_CC: { code: "PER_CC", per: "per cc", qtyWord: "cc", qtyHeader: "Quantity in cc", qtyBox: "cc", uom: "Cc" },
  PER_HOUR_3_SAMPLES: { code: "PER_HOUR_3_SAMPLES", per: "per hour (up to 3 samples)", qtyWord: "hours", qtyHeader: "Number of hours", qtyBox: "Hours", uom: "Hours" },
  PER_DAY: { code: "PER_DAY", per: "per day", qtyWord: "days", qtyHeader: "Number of days", qtyBox: "Days", uom: "Days" },
  PER_KG: { code: "PER_KG", per: "per kg", qtyWord: "kg", qtyHeader: "Quantity in kg", qtyBox: "kg", uom: "Kg" },
  PER_MONTH: { code: "PER_MONTH", per: "per month", qtyWord: "months", qtyHeader: "Number of months", qtyBox: "Months", uom: "Months" },
  FULL_CHAMBER: { code: "FULL_CHAMBER", per: "per full chamber", qtyWord: "chambers", qtyHeader: "Number of chambers", qtyBox: "Chambers", uom: "Chambers" },
  PER_HOUR_SAMPLES: { code: "PER_HOUR_SAMPLES", per: "per hour per sample", qtyWord: "hours x samples", qtyHeader: "Hours x samples", qtyBox: "Hours x samples", uom: "Hour-samples", twoBoxes: true },
  PER_JOB: { code: "PER_JOB", per: "for the job", qtyWord: "jobs", qtyHeader: "Number of jobs", qtyBox: "Jobs", uom: "Job" },
};

/** What a line saved before units existed was charged in. */
export const DEFAULT_QUOTE_UNIT: QuoteUnitCode = "PER_HOUR";

/** The units a person can choose. */
export const QUOTE_UNIT_CODES = (Object.keys(QUOTE_UNITS) as QuoteUnitCode[]).filter((c): c is UnitType => c !== "PER_JOB");

export const isQuoteUnitCode = (v: unknown): v is QuoteUnitCode => typeof v === "string" && v in QUOTE_UNITS;

/** The unit of a line: its own, or per hour when it has none (a quotation saved before units, or a facility with none set). */
export const unitOf = (code: string | null | undefined): QuoteUnit => (isQuoteUnitCode(code) ? QUOTE_UNITS[code] : QUOTE_UNITS[DEFAULT_QUOTE_UNIT]);

/**
 * The two column headings over the lines. With one unit for every line they say it ("Rate per sample", "Number of samples"); a quotation
 * that mixes units heads them "Rate" and "Quantity" and each line says its own unit under its figures. All per hour reads as it always did.
 */
export function columnHeaders(codes: readonly (string | null | undefined)[]): { rate: string; qty: string; mixed: boolean } {
  const units = [...new Set(codes.map((c) => unitOf(c).code))];
  if (units.length === 1) {
    const u = QUOTE_UNITS[units[0]];
    return { rate: `Rate ${u.per}`, qty: u.qtyHeader, mixed: false };
  }
  if (units.length === 0) return { rate: `Rate ${QUOTE_UNITS[DEFAULT_QUOTE_UNIT].per}`, qty: QUOTE_UNITS[DEFAULT_QUOTE_UNIT].qtyHeader, mixed: false };
  return { rate: "Rate", qty: "Quantity", mixed: true };
}

/** The unit's word for a quantity: "hours", but "hour" for one (a word with no plural, such as cc or kg, is always the same). */
export function qtyWordFor(code: string | null | undefined, qty: number): string {
  const u = unitOf(code);
  const one: Partial<Record<QuoteUnitCode, string>> = { PER_HOUR: "hour", PER_SAMPLE: "sample", PER_HOUR_3_SAMPLES: "hour", PER_DAY: "day", PER_MONTH: "month", FULL_CHAMBER: "chamber", PER_JOB: "job" };
  return qty === 1 && one[u.code] ? (one[u.code] as string) : u.qtyWord;
}

/** "8 hours", "1 day" (a plain count keeps its plural word only when it is not one). */
export function quantityText(code: string | null | undefined, qty: number): string {
  return `${qty} ${qtyWordFor(code, qty)}`;
}

/** A quantity made of hours and samples: the product, rounded to 3 decimals as every quantity is. */
export const hoursTimesSamples = (hours: number, samples: number): number => Math.round(hours * samples * 1000) / 1000;
