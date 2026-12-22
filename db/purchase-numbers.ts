/**
 * Gives out the purchase request, PCS, purchase order and goods receipt numbers. The running number comes from a counter that never
 * goes backwards, a number already used is skipped, and nothing is numbered until ACDRI has chosen the pattern and how the running number
 * counts (Settings > Purchase). A number is never reused. Free of Next.js imports.
 */
import { eq, sql } from "drizzle-orm";
import { counterKeyFor, formatNumber, numberProblem, type Series, type SeriesSettings } from "@/lib/purchase/numbers";
import { isCounterReset, isCounterScope } from "@/lib/quotes/number";
import { financialYear } from "@/lib/pricing";
import type { DB, Tx } from "./client";
import { UserFacingError } from "./quote-writer";
import { purCounters, purGrns, purNumberSeries, purOrders, purPcs, purRequests } from "./schema-purchase";

export async function seriesSettings(db: DB | Tx, series: Series): Promise<SeriesSettings> {
  const [row] = await db.select().from(purNumberSeries).where(eq(purNumberSeries.series, series));
  return row ? { prefix: row.prefix, pattern: row.pattern, scope: row.scope, reset: row.reset } : { prefix: null, pattern: null, scope: null, reset: null };
}

/** Why this kind of document cannot be numbered yet (plain words), or null. */
export async function numberNotice(db: DB | Tx, series: Series): Promise<string | null> {
  return numberProblem(series, await seriesSettings(db, series));
}

async function nextSeq(tx: DB | Tx, key: string): Promise<number> {
  const [row] = await tx
    .insert(purCounters)
    .values({ key, lastSeq: 1 })
    .onConflictDoUpdate({ target: purCounters.key, set: { lastSeq: sql`${purCounters.lastSeq} + 1` } })
    .returning({ seq: purCounters.lastSeq });
  return row.seq;
}

const COLUMN = { REQUEST: purRequests.requestNo, PCS: purPcs.pcsNo, PO: purOrders.poNo, GRN: purGrns.grnNo } as const;
const TABLE = { REQUEST: purRequests, PCS: purPcs, PO: purOrders, GRN: purGrns } as const;

async function isTaken(tx: DB | Tx, series: Series, no: string): Promise<boolean> {
  const rows = await tx.select({ n: COLUMN[series] }).from(TABLE[series]).where(eq(COLUMN[series], no)).limit(1);
  return rows.length > 0;
}

/** The next free number of this kind. Refuses, in plain words, until numbering is set up. */
export async function takeNumber(tx: Tx, series: Series, deptCode: string | null, date: string): Promise<string> {
  const s = await seriesSettings(tx, series);
  const problem = numberProblem(series, s);
  if (problem || !isCounterScope(s.scope) || !isCounterReset(s.reset)) throw new UserFacingError(problem ?? "The number is not set up yet.");
  const fy = financialYear(new Date(`${date}T00:00:00`));
  const dept = deptCode ?? "";
  const key = counterKeyFor(series, s.scope, s.reset, dept, date, fy);
  for (let i = 0; i < 50; i++) {
    const seq = await nextSeq(tx, key);
    const no = formatNumber((s.pattern ?? "").trim(), { prefix: s.prefix ?? "", dept, date, fy, seq });
    if (!(await isTaken(tx, series, no))) return no;
  }
  throw new UserFacingError("A free number could not be found. Please check the number pattern in Settings > Purchase.");
}
