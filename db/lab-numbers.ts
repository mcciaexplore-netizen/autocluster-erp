/**
 * Gives out the test report number: a base shared by the samples of a job (taken once, when the first report of the job is made) and a
 * letter per sample. Works like the quotation and inward numbers: the running number comes from a counter that never goes backwards,
 * a number already used is skipped, and nothing is numbered until ACDRI has chosen the pattern and how the running number counts
 * (Settings > Lab work). A number is never reused, even when a report is cancelled.
 */
import { eq, sql } from "drizzle-orm";
import { formatReportBase, isCounterReset, isCounterScope, prefixOf, reportCounterKey, reportNumberProblem, type ReportNumberSettings } from "@/lib/lab/numbers";
import { financialYear } from "@/lib/pricing";
import type { DB, Tx } from "./client";
import { getLabSettings } from "./lab-common";
import { UserFacingError } from "./quote-writer";
import { labCounters, labJobCards, labReports, settings } from "./schema";

export async function reportNumberSettings(db: DB | Tx): Promise<ReportNumberSettings> {
  const s = await getLabSettings(db);
  const [q] = await db.select({ p: settings.quoteNumberPrefix }).from(settings).where(eq(settings.id, 1));
  return { reportPrefix: s.reportPrefix, fallbackPrefix: q?.p ?? "", reportPattern: s.reportPattern, reportScope: s.reportScope, reportReset: s.reportReset };
}

/** Why a report cannot be numbered yet (plain words), or null. */
export async function reportNumberNotice(db: DB | Tx): Promise<string | null> {
  return reportNumberProblem(await reportNumberSettings(db));
}

async function nextSeq(tx: DB | Tx, key: string): Promise<number> {
  const [row] = await tx
    .insert(labCounters)
    .values({ key, lastSeq: 1 })
    .onConflictDoUpdate({ target: labCounters.key, set: { lastSeq: sql`${labCounters.lastSeq} + 1` } })
    .returning({ seq: labCounters.lastSeq });
  return row.seq;
}

async function isTaken(tx: DB | Tx, base: string): Promise<boolean> {
  const a = await tx.select({ id: labJobCards.id }).from(labJobCards).where(eq(labJobCards.reportBase, base)).limit(1);
  if (a.length) return true;
  const b = await tx.select({ id: labReports.id }).from(labReports).where(eq(labReports.reportBase, base)).limit(1);
  return b.length > 0;
}

/** The report base of a job card: the one it has, or the next free number (which is then kept on the card). Refuses until numbering is set up. */
export async function takeReportBase(tx: Tx, cardId: string, deptCode: string | null, date: string): Promise<string> {
  const [card] = await tx.select().from(labJobCards).where(eq(labJobCards.id, cardId)).for("update");
  if (!card) throw new UserFacingError("This job card could not be found.");
  if (card.reportBase) return card.reportBase;
  const s = await reportNumberSettings(tx);
  const problem = reportNumberProblem(s);
  if (problem || !isCounterScope(s.reportScope) || !isCounterReset(s.reportReset)) throw new UserFacingError(problem ?? "The test report number is not set up yet.");
  const fy = financialYear(new Date(`${date}T00:00:00`));
  const dept = deptCode ?? "";
  const key = reportCounterKey(s.reportScope, s.reportReset, dept, date, fy);
  for (let i = 0; i < 50; i++) {
    const seq = await nextSeq(tx, key);
    const base = formatReportBase((s.reportPattern ?? "").trim(), { prefix: prefixOf(s), dept, date, fy, seq });
    if (!(await isTaken(tx, base))) {
      await tx.update(labJobCards).set({ reportBase: base }).where(eq(labJobCards.id, cardId));
      return base;
    }
  }
  throw new UserFacingError("A free number could not be found. Please check the report number pattern in Settings > Lab work.");
}
