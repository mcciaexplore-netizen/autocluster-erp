/**
 * Gives out the numbers Projects needs: inward register, challan out, challan in and delivery challan. Works like the quotation number
 * (db/quote-acdri-writer.ts takeQuoteNumber): the running number comes from a counter that never goes backwards, a number already used
 * is skipped, and nothing is numbered until ACDRI has chosen the pattern and how the running number counts (Settings > Projects).
 */
import { eq, sql } from "drizzle-orm";
import { formatQuoteNumber, isCounterReset, isCounterScope } from "@/lib/quotes/number";
import { projectCounterKey, seriesProblem, seriesSetup, type Series } from "@/lib/projects/numbers";
import { financialYear } from "@/lib/pricing";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { inwardEntries, leadInwards, projectChallans, projectCounters, projectDeliveries, projectSettings, settings as settingsTable, type ProjectSettings } from "./schema";

/** The project settings with the number prefix filled in from Settings > Quotations when Projects has none of its own. */
export async function seriesSettingsOf(db: DB | Tx): Promise<ProjectSettings> {
  let [row] = await db.select().from(projectSettings).where(eq(projectSettings.id, 1));
  if (!row) {
    await db.insert(projectSettings).values({ id: 1 }).onConflictDoNothing();
    [row] = await db.select().from(projectSettings).where(eq(projectSettings.id, 1));
  }
  if (row.numberPrefix?.trim()) return row;
  const [q] = await db.select({ p: settingsTable.quoteNumberPrefix }).from(settingsTable).where(eq(settingsTable.id, 1));
  return { ...row, numberPrefix: q?.p ?? "" };
}

async function nextSeq(tx: DB | Tx, key: string): Promise<number> {
  const [row] = await tx
    .insert(projectCounters)
    .values({ key, lastSeq: 1 })
    .onConflictDoUpdate({ target: projectCounters.key, set: { lastSeq: sql`${projectCounters.lastSeq} + 1` } })
    .returning({ seq: projectCounters.lastSeq });
  return row.seq;
}

async function isTaken(tx: DB | Tx, series: Series, number: string): Promise<boolean> {
  if (series === "INWARD") {
    if ((await tx.select({ id: inwardEntries.id }).from(inwardEntries).where(eq(inwardEntries.number, number)).limit(1))[0]) return true;
    return !!(await tx.select({ id: leadInwards.id }).from(leadInwards).where(eq(leadInwards.number, number)).limit(1))[0];
  }
  if (series === "DELIVERY") return !!(await tx.select({ id: projectDeliveries.id }).from(projectDeliveries).where(eq(projectDeliveries.number, number)).limit(1))[0];
  return !!(await tx.select({ id: projectChallans.id }).from(projectChallans).where(eq(projectChallans.number, number)).limit(1))[0];
}

/** The notice (plain words) for a series that is not ready, or null: used by the screens and by the writers. */
export async function numberNotice(db: DB | Tx, series: Series): Promise<string | null> {
  return seriesProblem(await seriesSettingsOf(db), series);
}

/** Takes the next free number of a series. Refuses, in plain words, until the pattern and the counting choices are set. */
export async function takeProjectNumber(tx: Tx, series: Series, deptCode: string | null, date: string): Promise<string> {
  const s = await seriesSettingsOf(tx);
  const problem = seriesProblem(s, series);
  const x = seriesSetup(s, series);
  if (problem || !isCounterScope(x.scope) || !isCounterReset(x.reset)) throw new UserFacingError(problem ?? "The number is not set up yet.");
  const fy = financialYear(new Date(`${date}T00:00:00`));
  const dept = deptCode ?? "";
  const key = projectCounterKey(series, x.scope, x.reset, dept, date, fy);
  for (let i = 0; i < 50; i++) {
    const seq = await nextSeq(tx, key);
    const number = formatQuoteNumber(x.pattern, { prefix: s.numberPrefix ?? "", dept, date, fy, seq });
    if (!(await isTaken(tx, series, number))) return number;
  }
  throw new UserFacingError("A free number could not be found. Please check the number pattern in Settings > Projects.");
}
