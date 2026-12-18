/**
 * Gapless request numbers for the Payment Desk. One counter row per organisation, financial year and
 * series (pa_serial_counters); the row is locked with SELECT ... FOR UPDATE inside the caller's
 * transaction, so concurrent submissions never collide and a rolled-back submission never burns a number.
 */
import { and, eq } from "drizzle-orm";
import type { DB, Tx } from "../client";
import { UserFacingError } from "../quote-writer";
import { paRequestTypes, paSerialCounters } from "../schema-payadv";
import { financialYearFor, formatSerialNo, PA_SERIES, serialSeriesFor } from "../../lib/payadv/serial";
import type { PaRequestType, PaSeries } from "../../lib/payadv/permissions";

export interface AllocateSerialInput {
  orgId: string;
  series: PaSeries;
  /** The number prefix of the organisation (pa_request_types.serial_prefix), e.g. "CASH/MCCIA". */
  prefix: string;
  /** The instant the request is made; its India-time financial year picks the counter. */
  date: Date;
}

const isTransaction = (executor: DB | Tx): executor is Tx => typeof (executor as Tx).rollback === "function";

/**
 * Allocates the next number of (organisation, financial year, series) and returns it formatted,
 * `<prefix>/<financial year>/<4 digits>`. Call it INSIDE the transaction that inserts the request, so
 * the number and the request commit (or roll back) together. If handed a plain database handle it runs
 * in a transaction of its own, which is safe against duplicates but is no longer atomic with the caller's insert.
 */
export async function allocateSerial(executor: DB | Tx, input: AllocateSerialInput): Promise<string> {
  if (!isTransaction(executor)) return executor.transaction((tx) => allocateSerial(tx, input));
  const tx = executor;
  const prefix = input.prefix.trim();
  if (!prefix) throw new UserFacingError("Numbering is not set up for this request type. Please ask your administrator to set a number prefix.");
  if (!(PA_SERIES as readonly string[]).includes(input.series)) throw new UserFacingError("Unknown number series.");
  const financialYear = financialYearFor(input.date);
  const key = and(eq(paSerialCounters.orgId, input.orgId), eq(paSerialCounters.financialYear, financialYear), eq(paSerialCounters.series, input.series));

  // Make sure the counter row exists (a concurrent creator makes this a no-op), then take its lock.
  await tx.insert(paSerialCounters).values({ orgId: input.orgId, financialYear, series: input.series, lastNumber: 0 }).onConflictDoNothing();
  const [row] = await tx.select({ lastNumber: paSerialCounters.lastNumber }).from(paSerialCounters).where(key).for("update");
  const next = row.lastNumber + 1;
  await tx.update(paSerialCounters).set({ lastNumber: next }).where(key);
  return formatSerialNo(prefix, financialYear, next);
}

/**
 * Convenience for a submission: picks the series from the request type and payment mode (a Reimbursement
 * is numbered in the Payment Advice or Cash Voucher series of its mode), reads the prefix of that series
 * from the organisation's request types, and allocates. Returns the number and its financial year.
 */
export async function allocateRequestSerial(
  executor: DB | Tx,
  input: { orgId: string; requestType: PaRequestType; paymentMode?: "NEFT" | "CASH" | null; date: Date },
): Promise<{ serialNo: string; financialYear: string; series: PaSeries }> {
  const series = serialSeriesFor(input.requestType, input.paymentMode);
  const [type] = await executor
    .select({ serialPrefix: paRequestTypes.serialPrefix })
    .from(paRequestTypes)
    .where(and(eq(paRequestTypes.orgId, input.orgId), eq(paRequestTypes.type, series)));
  if (!type) throw new UserFacingError("Numbering is not set up for this request type. Please ask your administrator.");
  const serialNo = await allocateSerial(executor, { orgId: input.orgId, series, prefix: type.serialPrefix, date: input.date });
  return { serialNo, financialYear: financialYearFor(input.date), series };
}
