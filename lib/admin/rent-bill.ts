/**
 * Admin's monthly rent bill (Module 10, part 1, stage A3): what one agreement owes for one month, as the lines of a draft invoice. Plain functions, no
 * database and no Next.js, so the writer, the screens and the tests share them.
 *
 * Built on an AGREEMENT of a PARTY (a tenant today; an incubatee later is the same shape), and on the settings it is given (the department, the place of
 * supply, the codes and the tax rates), so another module with its own settings can use it without change.
 *
 * The rules (Pratik, 31 Dec):
 *  - Rent is a FULL month at the rate in force on the 1st (on the first day of the agreement when it starts inside the month). A part month, or a rent that
 *    changes inside the month, is not worked out: the draft says so and the person edits the amount, writing the reason in the narration.
 *  - Electricity is either the fixed amount of the month, or (by the meter) the units between the LAST reading dated on or before the end of the month and
 *    the LAST reading dated on or before the end of the month before, times the price of a unit, kept as ONE line (an invoice line cannot hold a price with
 *    three decimals). So every unit is counted in exactly one month, consecutive months chain on the same reading, and readings in between are neither
 *    counted twice nor dropped. A tenant's first month has no earlier reading: the first reading on file is the opening, and the bill says so.
 *    A raised bill never changes; a draft can be worked out again (db/admin-rent-bill-writer.ts, refreshRentBill).
 *  - A raised bill REMEMBERS the meter reading it started on and the one it ended on (Issue #165). The next bill starts from the reading the last raised bill
 *    ended on, even when a reading dated inside that month was added or corrected after the bill was raised (those units go on the next bill, and it says
 *    so), and a month never takes units that a LATER raised bill already covers (the draft then waits, like a month with no reading).
 *  - A meter month with no usable reading still gets its draft, with the rent line only; the draft is held (electricityPending) until the electricity line
 *    is added from a later reading or left out with a reason.
 *  - Money is whole paise.
 */

import { toRupeeString } from "@/lib/invoicing/calc";
import type { RawLine } from "@/lib/invoicing/docs";
import { formatDate } from "@/lib/format";
import { amountForUnits, termOn, unitRateText, unitsBetween, type ElectricityTerm, type ReadingInput } from "./electricity";

/** What a bill needs from Settings. Empty text / null = not set yet. */
export interface BillSettings {
  deptCode: string | null;
  /** The state of the rented property (the two-digit GST state code): the place of supply of the bill. */
  placeOfSupplyCode: string | null;
  rentHsnSac: string;
  rentGstPct: string | null;
  electricityHsnSac: string;
  electricityGstPct: string | null;
  /** Days to pay; null = the usual days of Settings > Invoicing. */
  creditDays: number | null;
}

export interface BillPeriod {
  fromDate: string;
  toDate: string;
  monthlyRentPaise: number;
}

/** One agreement with everything its bill is made from. */
export interface BillAgreement {
  agreementNo: string;
  spaceName: string;
  startsOn: string;
  endsOn: string;
  status: string;
  endedOn: string | null;
  periods: BillPeriod[];
  terms: ElectricityTerm[];
  readings: ReadingInput[];
  /** The bills of this agreement that are raised and by the meter, with the readings they started and ended on (none when it has none). */
  raisedMeters?: RaisedMeter[];
}

/** The meter readings a bill started on and ended on (the reading and the day it was read). */
export interface MeterSpan {
  fromReading: string;
  fromOn: string;
  toReading: string;
  toOn: string;
}

/** A raised bill's meter span, with the month it is for. */
export interface RaisedMeter extends MeterSpan {
  month: string;
}

export interface RentBill {
  /** The first day of the month billed. */
  month: string;
  lines: RawLine[];
  rentPaise: number;
  electricityPaise: number;
  /** No usable meter reading: the draft has the rent line only and cannot be raised until the electricity is filled in or left out with a reason. */
  electricityPending: boolean;
  /** What to look at on the draft, in plain words. */
  warnings: string[];
  /** The meter readings the electricity line runs from and to; null when there is no meter electricity on the draft. */
  meter: MeterSpan | null;
}

export type BillResult = { ok: true; bill: RentBill } | { ok: false; reason: string };

export type ElectricityResult =
  | { kind: "none" }
  | { kind: "line"; line: RawLine; paise: number; warnings: string[]; meter?: MeterSpan }
  | { kind: "pending"; message: string }
  | { kind: "problem"; reason: string };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12-01" is a first of a month. */
export const isMonthStart = (s: unknown): s is string => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])-01$/.test(s);

/** "December 2026". */
export const monthLabel = (month: string): string => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** The last day of the month that starts on `month`. */
export function monthEnd(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return `${month.slice(0, 8)}${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

/** The first day of the month a date is in. */
export const monthOf = (day: string): string => `${day.slice(0, 7)}-01`;

/** The first of the month after `month`. */
export function nextMonth(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

/** Why the settings are not enough to make a bill, in plain words; null when they are. */
export function settingsProblem(s: BillSettings): string | null {
  const missing: string[] = [];
  if (!s.deptCode) missing.push("the department the bills are made under");
  if (!s.placeOfSupplyCode) missing.push("the state of the rented property");
  if (s.rentGstPct == null) missing.push("the GST rate of the rent line");
  if (!missing.length) return null;
  return `Accounts has not set ${missing.join(", ")} yet (Settings > Admin > Rent bills).`;
}

/** The last day the agreement counts: its end date, or the day it was ended early. */
export const effectiveEnd = (a: Pick<BillAgreement, "endsOn" | "status" | "endedOn">): string => (a.status === "ENDED" && a.endedOn && a.endedOn < a.endsOn ? a.endedOn : a.endsOn);

/** The first day of the month that counts for this agreement (the 1st, or the day the agreement starts when that is later); null when it does not run in the month. */
export function anchorDay(a: Pick<BillAgreement, "startsOn" | "endsOn" | "status" | "endedOn">, month: string): string | null {
  const end = monthEnd(month);
  if (a.startsOn > end || effectiveEnd(a) < month) return null;
  return a.startsOn > month ? a.startsOn : month;
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The electricity of a month (see the rules above). Gives the line, or why there is none. */
export function electricityOf(month: string, a: BillAgreement, s: BillSettings): ElectricityResult {
  const anchor = anchorDay(a, month);
  if (!anchor) return { kind: "none" };
  const end = monthEnd(month);
  const term = termOn(a.terms, anchor);
  if (!term) return { kind: "none" };
  const warnings: string[] = [];
  const later = a.terms.find((t) => t.fromDate > anchor && t.fromDate <= end);
  if (later) warnings.push(`The electricity arrangement changes on ${formatDate(later.fromDate)}, inside the month. The draft uses the one in force on ${formatDate(anchor)}: change the amount in the draft and write the reason in the narration.`);
  const wanted = `${monthLabel(month)}`;
  const base = { hsnSac: s.electricityHsnSac, uom: "Month", qty: "1.000", discountPct: "0" };
  if (s.electricityGstPct == null) return { kind: "problem", reason: "Accounts has not set the GST rate of the electricity line yet (Settings > Admin > Rent bills). Write 0 if there is no GST on it." };

  if (term.mode === "FIXED") {
    const paise = term.fixedMonthlyPaise ?? 0;
    if (paise <= 0) return { kind: "none" };
    return { kind: "line", paise, warnings, line: { ...base, description: `Electricity charges for ${wanted}: fixed amount`, unitPrice: toRupeeString(paise), gstPct: s.electricityGstPct } };
  }

  // By the meter: the LAST reading dated on or before the end of the month, minus the LAST reading dated on or before the end of the month before.
  const sorted = [...a.readings].sort((x, y) => x.readOn.localeCompare(y.readOn));
  let at = -1;
  let before = -1;
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].readOn <= end) at = i;
    if (sorted[i].readOn < month) before = i;
  }
  if (at < 0 || sorted[at].readOn < month) return { kind: "pending", message: `There is no meter reading dated in ${wanted}, so the electricity could not be worked out. Add the reading, then add the electricity to the draft, or leave it out and say why.` };
  // No reading before the month: the first reading on file is the opening (a tenant's first month).
  const firstOnFile = before < 0;
  const opening = firstOnFile ? 0 : before;
  if (opening === at) return { kind: "pending", message: `Only one meter reading is on file (the starting one), so the units used in ${wanted} cannot be worked out. Add the next reading, then add the electricity to the draft, or leave it out and say why.` };
  let prev: { readOn: string; reading: string } = sorted[opening];
  // A reading dated inside a month whose bill is already raised: that bill ended on ITS reading, and this one starts there, so a reading added or corrected in
  // that month since leaves no unit unbilled (its units are on this bill).
  const raised = (a.raisedMeters ?? []).filter((r) => r.month !== month);
  const openedIn = firstOnFile ? undefined : raised.find((r) => r.month === monthOf(prev.readOn));
  if (openedIn) {
    const moved = Number(prev.reading) !== Number(openedIn.toReading) || prev.readOn !== openedIn.toOn;
    if (moved) warnings.push(`This bill starts from meter ${openedIn.toReading} on ${formatDate(openedIn.toOn)}, where the raised bill of ${monthLabel(openedIn.month)} ended. The reading of ${formatDate(prev.readOn)} (${prev.reading}) was added or changed after that bill was raised, so its units are on this bill and none is lost.`);
    prev = { readOn: openedIn.toOn, reading: openedIn.toReading };
  }
  const last = sorted[at];
  const units = unitsBetween(prev.reading, last.reading);
  if (units == null) return { kind: "pending", message: `The meter reading of ${formatDate(last.readOn)} is lower than the one before it. Please correct the reading, then add the electricity to the draft, or leave it out and say why.` };
  // A LATER bill that is already raised starts at a reading below this month's last one: those units are on that bill already.
  const laterBill = raised.filter((r) => r.month > month).sort((x, y) => x.month.localeCompare(y.month))[0];
  if (laterBill && Number(last.reading) > Number(laterBill.fromReading)) {
    return { kind: "pending", message: `The units of ${wanted} up to meter ${last.reading} overlap the bill of ${monthLabel(laterBill.month)}, which is already raised and starts from meter ${laterBill.fromReading} (read on ${formatDate(laterBill.fromOn)}), so some of these units are billed there already. Leave the electricity out of this draft and say why (its units are on that bill), or cancel that bill in Invoicing and make the months again.` };
  }
  const paise = amountForUnits(units, term.unitRatePaise ?? "0");
  if (paise <= 0) return { kind: "none" };
  if (firstOnFile) warnings.push(`No meter reading dated before ${wanted} is on file, so the first reading on file (${formatDate(prev.readOn)}) is taken as the opening.`);
  if (last.readOn < end) warnings.push(`The latest reading is dated ${formatDate(last.readOn)}, not at the end of the month.`);
  return {
    kind: "line",
    paise,
    warnings,
    meter: { fromReading: prev.reading, fromOn: prev.readOn, toReading: last.reading, toOn: last.readOn },
    line: { ...base, description: `Electricity charges for ${wanted}: ${Number(units).toLocaleString("en-IN")} units at ${unitRateText(term.unitRatePaise ?? "0")} a unit (meter ${prev.reading} on ${formatDate(prev.readOn)} to ${last.reading} on ${formatDate(last.readOn)}${firstOnFile ? "; the first reading on file is the opening" : ""})`, unitPrice: toRupeeString(paise), gstPct: s.electricityGstPct },
  };
}

/** The bill of one agreement for one month. */
export function buildRentBill(month: string, a: BillAgreement, s: BillSettings): BillResult {
  if (!isMonthStart(month)) return { ok: false, reason: "Please choose a month." };
  const wanted = monthLabel(month);
  const anchor = anchorDay(a, month);
  if (!anchor) return { ok: false, reason: `The agreement is not running in ${wanted}.` };
  const bad = settingsProblem(s);
  if (bad) return { ok: false, reason: bad };
  const end = monthEnd(month);
  const period = a.periods.find((p) => p.fromDate <= anchor && anchor <= p.toDate);
  if (!period || period.monthlyRentPaise <= 0) return { ok: false, reason: `No rent is set for ${wanted}. Please check the rent periods of the agreement.` };
  const warnings: string[] = [];
  if (a.startsOn > month) warnings.push(`The agreement starts on ${formatDate(a.startsOn)}, so ${wanted} is a part month. The draft has the full month: change the amount and write the reason in the narration.`);
  if (effectiveEnd(a) < end) warnings.push(`The agreement ends on ${formatDate(effectiveEnd(a))}, so ${wanted} is a part month. The draft has the full month: change the amount and write the reason in the narration.`);
  const change = a.periods.find((p) => p.fromDate > anchor && p.fromDate <= end);
  if (change) warnings.push(`The rent changes on ${formatDate(change.fromDate)}, inside the month. The draft has the rent in force on ${formatDate(anchor)}: change the amount and write the reason in the narration.`);

  const where = a.agreementNo ? `${a.spaceName} (agreement ${a.agreementNo})` : a.spaceName;
  const rent: RawLine = { description: `Rent for ${wanted}: ${where}`, hsnSac: s.rentHsnSac, uom: "Month", qty: "1.000", unitPrice: toRupeeString(period.monthlyRentPaise), discountPct: "0", gstPct: s.rentGstPct as string };
  const lines = [rent];
  let electricityPaise = 0;
  let electricityPending = false;
  let meter: MeterSpan | null = null;
  const e = electricityOf(month, a, s);
  if (e.kind === "problem") return { ok: false, reason: e.reason };
  if (e.kind === "line") {
    lines.push(e.line);
    electricityPaise = e.paise;
    meter = e.meter ?? null;
    warnings.push(...e.warnings);
  } else if (e.kind === "pending") {
    electricityPending = true;
    warnings.push(e.message);
  }
  return { ok: true, bill: { month, lines, rentPaise: period.monthlyRentPaise, electricityPaise, electricityPending, warnings, meter } };
}

/**
 * What a bill's lines come to NOW, split the way the screens show it: the rent (lines that begin "Rent for"), the electricity (lines that begin
 * "Electricity") and anything else on the bill. Amounts are before tax. When Accounts changed the draft, this follows the lines, not what the bill was made
 * with. If no line begins "Rent for" (its words were edited), the first line that is not electricity counts as the rent.
 */
export function amountsOfLines(lines: readonly { lineNo: number; description: string; taxablePaise: number }[]): { rentPaise: number; electricityPaise: number; otherPaise: number } {
  const sorted = [...lines].sort((a, b) => a.lineNo - b.lineNo);
  const kind = (d: string) => (/^\s*rent for /i.test(d) ? "rent" : /^\s*electricity/i.test(d) ? "electricity" : "other");
  const kinds = sorted.map((l) => kind(l.description));
  if (!kinds.includes("rent")) {
    const first = kinds.indexOf("other");
    if (first >= 0) kinds[first] = "rent";
  }
  const sum = (k: string) => sorted.reduce((n, l, i) => n + (kinds[i] === k ? l.taxablePaise : 0), 0);
  return { rentPaise: sum("rent"), electricityPaise: sum("electricity"), otherPaise: sum("other") };
}

/** The codes (HSN / SAC) of Settings > Admin > Rent bills that are still empty, in plain words. A bill cannot be raised while one of its lines has no code. */
export function missingCodes(rentHsnSac: string, electricityHsnSac: string): string[] {
  const out: string[] = [];
  if (!rentHsnSac.trim()) out.push("the rent code");
  if (!electricityHsnSac.trim()) out.push("the electricity code");
  return out;
}

/** The narration a new rent draft starts with. */
export const rentNarration = (month: string, usual: string): string => `Rent bill for ${monthLabel(month)}.${usual.trim() ? ` ${usual.trim()}` : ""}`.slice(0, 500);

/** "₹1,234.00" for the screens. */
export const billMoney = rupees;
