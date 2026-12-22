/**
 * Fixed-rate contracts with a vendor for a set period, and the margin ACDRI adds on outsourced work (Pratik's answer 2 for Module 8).
 * A contract is asked for through the approval table's row 17 ("rate contract"); while it is active an order to that vendor needs no new
 * vendor quotation or approved PCS. Nothing is deleted: a contract ends, with a reason. Free of Next.js imports (scripts and tests use it).
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { bestContract, cleanContractInput, CONTRACT_STATUS_LABEL, type ContractInput } from "@/lib/purchase/contracts";
import { cleanMargin } from "@/lib/purchase/margin";
import { formatDate } from "@/lib/format";
import type { DB, Tx } from "./client";
import { raiseFlow } from "./flow-writer";
import { checkPurchaseFiles, CONTRACT_ENTITY, CONTRACT_SUBJECT, nameOf, needReason, plain, purLog, SETTING_ENTITY } from "./purchase-common";
import { vendorOrderProblem } from "./purchase-vendor-writer";
import { UserFacingError } from "./quote-writer";
import { departments, flowSteps, vendors, type FlowRequest } from "./schema";
import { purDeptMargins, purVendorContracts, type PurVendorContract } from "./schema-purchase";

const link = "/purchase/contracts";
const NOT_FOUND = "This contract could not be found.";

async function lockContract(tx: Tx, id: string): Promise<PurVendorContract> {
  const [c] = await tx.select().from(purVendorContracts).where(eq(purVendorContracts.id, id)).for("update");
  if (!c) throw new UserFacingError(NOT_FOUND);
  return c;
}

/** The active contract that covers an order to this vendor for this department on this day, if there is one (the department's own first). */
export async function applicableContract(db: DB | Tx, vendorId: string, deptCode: string, day: string): Promise<PurVendorContract | null> {
  const rows = await db.select().from(purVendorContracts).where(and(eq(purVendorContracts.vendorId, vendorId), eq(purVendorContracts.status, "ACTIVE")));
  return bestContract(rows, { vendorId, deptCode, day });
}

/** Writes a contract and sends it for approval (row 17). It becomes active only when approved. */
export async function addContract(db: DB, raw: Partial<ContractInput>, userId: string, reason: string): Promise<{ id: string; requestId: string }> {
  const why = needReason(reason);
  const v = plain(() => cleanContractInput(raw));
  return db.transaction(async (tx) => {
    const problem = await vendorOrderProblem(tx, v.vendorId);
    if (problem) throw new UserFacingError(problem);
    if (v.deptCode) {
      const [d] = await tx.select({ code: departments.code }).from(departments).where(eq(departments.code, v.deptCode));
      if (!d) throw new UserFacingError("Please choose the department again.");
    }
    if (v.fileId) await checkPurchaseFiles(tx, [v.fileId], "The attached file could not be found. Please attach it again.");
    const by = await nameOf(tx, userId);
    const [vendor] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, v.vendorId));
    const [made] = await tx
      .insert(purVendorContracts)
      .values({ vendorId: v.vendorId, deptCode: v.deptCode, title: v.title, scope: v.scope, rate: v.rate, unit: v.unit, validFrom: v.validFrom, validTo: v.validTo, status: "WAITING", fileId: v.fileId, createdBy: userId, createdByName: by })
      .returning({ id: purVendorContracts.id });
    const req = await raiseFlow(tx, {
      ruleKey: "rate_contract",
      subjectKind: CONTRACT_SUBJECT,
      subjectId: made.id,
      subjectLabel: `Rate contract: ${v.title}`,
      link,
      deptCode: v.deptCode,
      summary: `Fixed-rate contract "${v.title}" with ${vendor?.name ?? "the vendor"}, ${formatDate(v.validFrom)} to ${formatDate(v.validTo)}`,
      reason: why,
      payload: { kind: "VENDOR_CONTRACT", vendorId: v.vendorId },
      requestedBy: userId,
    });
    await tx.update(purVendorContracts).set({ flowRequestId: req.id, updatedAt: new Date() }).where(eq(purVendorContracts.id, made.id));
    await purLog(tx, { type: CONTRACT_ENTITY, id: made.id }, "asked", `${by} asked for approval of the fixed-rate contract "${v.title}" with ${vendor?.name ?? "the vendor"}.`, why);
    return { id: made.id, requestId: req.id };
  });
}

/** Stops an active contract before its end date. A reason is needed; orders already made under it stay as they are. */
export async function endContract(db: DB, id: string, reason: string, userId: string): Promise<void> {
  const why = needReason(reason);
  await db.transaction(async (tx) => {
    const c = await lockContract(tx, id);
    if (c.status === "WAITING") throw new UserFacingError("This contract is waiting for approval. Withdraw the request first (My approvals).");
    if (c.status !== "ACTIVE") throw new UserFacingError(`This contract is already ${CONTRACT_STATUS_LABEL[c.status as keyof typeof CONTRACT_STATUS_LABEL]?.toLowerCase() ?? "closed"}.`);
    await tx.update(purVendorContracts).set({ status: "ENDED", endedReason: why, updatedAt: new Date() }).where(eq(purVendorContracts.id, id));
    await purLog(tx, { type: CONTRACT_ENTITY, id }, "ended", `${await nameOf(tx, userId)} ended the contract "${c.title}" early.`, why);
  });
}

async function lastDecision(tx: Tx, requestId: string) {
  const [s] = await tx.select().from(flowSteps).where(and(eq(flowSteps.requestId, requestId), inArray(flowSteps.action, ["APPROVE", "REJECT", "CANCEL"]))).orderBy(desc(flowSteps.id)).limit(1);
  return s ?? null;
}

/** The approval table approved the contract: it is active. */
export async function applyContractApproved(tx: Tx, req: FlowRequest) {
  if (!req.subjectId) return;
  const c = await lockContract(tx, req.subjectId);
  if (c.status !== "WAITING") return;
  await tx.update(purVendorContracts).set({ status: "ACTIVE", updatedAt: new Date() }).where(eq(purVendorContracts.id, c.id));
  const last = await lastDecision(tx, req.id);
  await purLog(tx, { type: CONTRACT_ENTITY, id: c.id }, "approved", `The contract "${c.title}" was approved${last ? ` by ${await nameOf(tx, last.userId)}` : ""}. Orders to this vendor until ${formatDate(c.validTo)} need no new quotation or PCS.`);
}

/** The approval was refused or withdrawn. */
export async function contractEnded(tx: Tx, req: FlowRequest, why: "rejected" | "withdrawn") {
  if (!req.subjectId) return;
  const [c] = await tx.select().from(purVendorContracts).where(eq(purVendorContracts.id, req.subjectId));
  if (!c || c.status !== "WAITING") return;
  await tx.update(purVendorContracts).set({ status: why === "rejected" ? "REJECTED" : "CANCELLED", updatedAt: new Date() }).where(eq(purVendorContracts.id, c.id));
  await purLog(tx, { type: CONTRACT_ENTITY, id: c.id }, why === "rejected" ? "not approved" : "withdrawn", `The contract "${c.title}" was ${why === "rejected" ? "not approved" : "withdrawn"}.`);
}

// ---- The margin of each department ------------------------------------------------------------------------------------------------------

export interface MarginInput {
  deptCode: string;
  /** Percent as typed; empty clears the department's margin. */
  margin: string;
}

/** Saves the margin of each department listed: a number sets it, an empty box clears it. Every change is in History. */
export async function saveMargins(db: DB, input: MarginInput[], userId: string): Promise<{ changed: number }> {
  if (input.length > 200) throw new UserFacingError("That is too many departments.");
  return db.transaction(async (tx) => {
    const depts = new Map((await tx.select({ code: departments.code, name: departments.name }).from(departments)).map((d) => [d.code, d.name]));
    const before = new Map((await tx.select().from(purDeptMargins)).map((m) => [m.deptCode, m.marginPct]));
    const by = await nameOf(tx, userId);
    let changed = 0;
    for (const row of input) {
      const name = depts.get(row.deptCode);
      if (!name) throw new UserFacingError("A department could not be found. Please refresh the page.");
      const text = String(row.margin ?? "").trim();
      const was = before.get(row.deptCode) ?? null;
      if (!text) {
        if (was == null) continue;
        await tx.delete(purDeptMargins).where(eq(purDeptMargins.deptCode, row.deptCode));
        await purLog(tx, { type: SETTING_ENTITY, id: `margin:${row.deptCode}` }, "changed", `${by} cleared the margin of ${name} (was ${Number(was)}%).`);
        changed++;
        continue;
      }
      const pct = plain(() => cleanMargin(text, `the margin of ${name}`));
      if (was != null && Number(was) === Number(pct)) continue;
      await tx
        .insert(purDeptMargins)
        .values({ deptCode: row.deptCode, marginPct: pct })
        .onConflictDoUpdate({ target: purDeptMargins.deptCode, set: { marginPct: pct, updatedAt: new Date() } });
      await purLog(tx, { type: SETTING_ENTITY, id: `margin:${row.deptCode}` }, "changed", `${by} set the margin of ${name} to ${Number(pct)}%${was != null ? ` (was ${Number(was)}%)` : ""}.`);
      changed++;
    }
    return { changed };
  });
}

/** The margin of one department in percent as text ("15.00"), or null when none is set. */
export async function marginOfDept(db: DB | Tx, deptCode: string): Promise<string | null> {
  const [m] = await db.select({ pct: purDeptMargins.marginPct }).from(purDeptMargins).where(eq(purDeptMargins.deptCode, deptCode));
  return m?.pct ?? null;
}
