/**
 * Settings > Purchase (Module 8): the number patterns of the four documents, the limits (minimum suppliers, the amount above which a PCS
 * is needed, the days a request may wait), the emergency receipt limit, and the Approval Form's bands (guidance on a request). Every
 * change is in History. Free of Next.js imports.
 */
import { asc, eq } from "drizzle-orm";
import { bandsProblem } from "@/lib/purchase/requests";
import { cleanLine, LIMIT } from "@/lib/purchase/limits";
import { isSeries, numberProblem, SERIES_LABEL, seriesPatternProblem, type Series } from "@/lib/purchase/numbers";
import { counterPatternProblem, isCounterReset, isCounterScope } from "@/lib/quotes/number";
import { rupeesToPaise } from "@/lib/quotes/lines";
import type { DB } from "./client";
import { saveEmergencyLimit } from "./org-writer";
import { getPurSettings, nameOf, plain, purLog, SETTING_ENTITY } from "./purchase-common";
import { UserFacingError } from "./quote-writer";
import { purBands, purNumberSeries, purSettings } from "./schema-purchase";
import { typedNumber } from "@/lib/quotes/strict-number";

export interface SeriesInput {
  prefix: string;
  pattern: string;
  scope: string;
  reset: string;
}

/** Saves the number pattern of one kind of document. The scope and the restart may stay empty (nothing is numbered until both are chosen). */
export async function saveSeries(db: DB, series: string, input: SeriesInput, userId: string) {
  if (!isSeries(series)) throw new UserFacingError("This kind of number could not be found.");
  const prefix = plain(() => cleanLine(input.prefix, 20, "the prefix"));
  const pattern = plain(() => cleanLine(input.pattern, 80, "the pattern"));
  const scope = String(input.scope ?? "").trim() || null;
  const reset = String(input.reset ?? "").trim() || null;
  const p = seriesPatternProblem(pattern);
  if (p) throw new UserFacingError(p);
  if (scope && !isCounterScope(scope)) throw new UserFacingError("Please choose how the running number counts.");
  if (reset && !isCounterReset(reset)) throw new UserFacingError("Please choose when the running number starts again.");
  const m = counterPatternProblem(pattern, scope, reset);
  if (m) throw new UserFacingError(m);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(purNumberSeries).where(eq(purNumberSeries.series, series));
    await tx
      .insert(purNumberSeries)
      .values({ series, prefix: prefix || null, pattern, scope, reset })
      .onConflictDoUpdate({ target: purNumberSeries.series, set: { prefix: prefix || null, pattern, scope, reset, updatedAt: new Date() } });
    const ready = numberProblem(series as Series, { prefix, pattern, scope, reset }) === null;
    const same = before && (before.prefix ?? "") === prefix && before.pattern === pattern && (before.scope ?? "") === (scope ?? "") && (before.reset ?? "") === (reset ?? "");
    if (!same) {
      await purLog(tx, { type: SETTING_ENTITY, id: series }, "changed", `${await nameOf(tx, userId)} changed the ${SERIES_LABEL[series as Series]} number: pattern ${pattern}${prefix ? `, prefix ${prefix}` : ""}${scope ? `, ${scope === "DEPARTMENT" ? "a running number for each department" : "one running number for the institute"}` : ""}${reset ? `, starts again every ${reset === "MONTH" ? "month" : "financial year"}` : ""}${ready ? "" : " (still not ready to number)"}.`);
    }
    return { ready };
  });
}

export interface LimitsInput {
  minSuppliers: number;
  /** Rupees as typed; empty means no amount is set. */
  pcsRequiredAbove: string;
  waitDays: number;
  /** The two warnings before an agreement ends, in days (left out: unchanged). */
  contractWarnFirstDays?: number;
  contractWarnSecondDays?: number;
}

export async function saveLimits(db: DB, input: LimitsInput, userId: string) {
  const min = typedNumber(input.minSuppliers);
  if (!Number.isInteger(min) || min < 1 || min > 3) throw new UserFacingError("The minimum number of suppliers to compare is 1, 2 or 3.");
  const days = typedNumber(input.waitDays);
  if (!Number.isInteger(days) || days < 1 || days > 60) throw new UserFacingError("Please give the days a request may wait as a whole number from 1 to 60.");
  const warnFirst = input.contractWarnFirstDays;
  const warnSecond = input.contractWarnSecondDays;
  const warnWhole = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 365;
  if ((warnFirst !== undefined && !warnWhole(warnFirst)) || (warnSecond !== undefined && !warnWhole(warnSecond))) throw new UserFacingError("Please give the days before an agreement ends as whole numbers from 1 to 365.");
  const text = String(input.pcsRequiredAbove ?? "").trim();
  let above: number | null = null;
  if (text) {
    above = rupeesToPaise(text);
    if (above == null || above <= 0) throw new UserFacingError("Please write the amount in rupees (more than 0), or leave it empty.");
  }
  return db.transaction(async (tx) => {
    const before = await getPurSettings(tx);
    const first = warnFirst ?? before.contractWarnFirstDays;
    const second = warnSecond ?? before.contractWarnSecondDays;
    if (second >= first) throw new UserFacingError("The second warning must be closer to the end of the agreement than the first: use fewer days for it.");
    await tx.update(purSettings).set({ minSuppliers: min, pcsRequiredAbovePaise: above, waitDays: days, contractWarnFirstDays: first, contractWarnSecondDays: second, updatedAt: new Date() }).where(eq(purSettings.id, 1));
    const rs = (p: number | null) => (p == null ? "not set" : `Rs ${(p / 100).toLocaleString("en-IN")}`);
    const changes: string[] = [];
    if (before.minSuppliers !== min) changes.push(`minimum suppliers ${min} (was ${before.minSuppliers})`);
    if (before.pcsRequiredAbovePaise !== above) changes.push(`PCS needed above ${rs(above)} (was ${rs(before.pcsRequiredAbovePaise)})`);
    if (before.waitDays !== days) changes.push(`a request may wait ${days} days (was ${before.waitDays})`);
    if (before.contractWarnFirstDays !== first || before.contractWarnSecondDays !== second) changes.push(`agreements are warned about ${first} and ${second} days before they end (were ${before.contractWarnFirstDays} and ${before.contractWarnSecondDays})`);
    if (changes.length) await purLog(tx, { type: SETTING_ENTITY, id: "limits" }, "changed", `${await nameOf(tx, userId)} changed: ${changes.join("; ")}.`);
    return { changed: changes.length };
  });
}

/** The emergency goods receipt limit is the same one Settings > Organisation shows (one value, in one place); this is a second way to set it. */
export async function savePurchaseEmergencyLimit(db: DB, rupees: unknown, userId: string) {
  const line = await saveEmergencyLimit(db, rupees);
  await purLog(db, { type: SETTING_ENTITY, id: "emergency_limit" }, "changed", `${await nameOf(db, userId)} set: ${line}`);
  return line;
}

export interface BandInput {
  from: string;
  to: string;
  method: string;
  signatories: string;
}

export const MAX_BANDS = 20;

/** Replaces the band table (guidance only). It starts empty: nothing ACDRI-specific is written here. */
export async function saveBands(db: DB, input: BandInput[], userId: string) {
  if (input.length > MAX_BANDS) throw new UserFacingError(`Up to ${MAX_BANDS} bands can be kept.`);
  const rows = input.map((b, i) => {
    const n = i + 1;
    const from = String(b.from ?? "").trim() ? rupeesToPaise(b.from) : 0;
    if (from == null) throw new UserFacingError(`Band ${n}: please write the lower amount in rupees.`);
    const toText = String(b.to ?? "").trim();
    const to = toText ? rupeesToPaise(toText) : null;
    if (toText && to == null) throw new UserFacingError(`Band ${n}: please write the upper amount in rupees, or leave it empty for "and above".`);
    const method = plain(() => cleanLine(b.method, 200, `the method of band ${n}`));
    const signatories = plain(() => cleanLine(b.signatories, LIMIT.line, `the signatories of band ${n}`));
    if (!method && !signatories) throw new UserFacingError(`Band ${n}: please write the method or the signatories.`);
    return { amountFromPaise: from, amountToPaise: to, method, signatories, sortOrder: i };
  });
  const problem = bandsProblem(rows);
  if (problem) throw new UserFacingError(problem);
  return db.transaction(async (tx) => {
    const before = await tx.select().from(purBands).orderBy(asc(purBands.sortOrder));
    await tx.delete(purBands);
    if (rows.length) await tx.insert(purBands).values(rows);
    await purLog(tx, { type: SETTING_ENTITY, id: "bands" }, "changed", `${await nameOf(tx, userId)} changed the band table: ${rows.length} band${rows.length === 1 ? "" : "s"} (was ${before.length}).`);
    return { count: rows.length };
  });
}
