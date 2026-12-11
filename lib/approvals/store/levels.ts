import "server-only";
import { asc, eq } from "drizzle-orm";
import { aprApproverRules, db } from "./db";

/**
 * Store: the approval levels saved in Settings > Approvals > Approval levels (table `apr_approver_rules`, one row per level).
 * ERPOne addition (the original hub routed by its roles in code): request_type "hr" holds the HR levels, "expenditure_large" the
 * spending levels (both expense forms) and "budget" the levels a budget goes through after the approver its requester picks.
 */
export type ApproverRuleRow = {
  requestType: "hr" | "expenditure_small" | "expenditure_large" | "budget";
  stepNo: number;
  stepLabel: string;
  minAmountPaise: number;
  maxAmountPaise: number | null;
  approverUserIds: string[];
  active: boolean;
};

const COLUMNS = {
  requestType: aprApproverRules.requestType,
  stepNo: aprApproverRules.stepNo,
  stepLabel: aprApproverRules.stepLabel,
  minAmountPaise: aprApproverRules.minAmountPaise,
  maxAmountPaise: aprApproverRules.maxAmountPaise,
  approverUserIds: aprApproverRules.approverUserIds,
  active: aprApproverRules.active,
};

/** Every saved level, by form and level number. */
export async function listApproverRules(): Promise<ApproverRuleRow[]> {
  return db.select(COLUMNS).from(aprApproverRules).orderBy(asc(aprApproverRules.requestType), asc(aprApproverRules.stepNo), asc(aprApproverRules.minAmountPaise));
}

/** Replaces one form's levels in one transaction (an empty list goes back to the defaults). */
export async function replaceApproverRules(requestType: ApproverRuleRow["requestType"], rows: Omit<ApproverRuleRow, "requestType">[]): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(aprApproverRules).where(eq(aprApproverRules.requestType, requestType));
    if (rows.length) await tx.insert(aprApproverRules).values(rows.map((r) => ({ ...r, requestType })));
  });
}
