/**
 * Asking to cancel an invoice or a sales order (approval table row 5), from Invoicing. The action has already checked invoicing.cancel and
 * the department, so the table's "asked by" column is not asked again (checkRequester: false): the table lists Levels 3 and 11 (Pratik's
 * answer 1, narrowed by Pratham's item 16), but a role that is not one of the levels (Manager, Accounts, the HOD role) may hold invoicing.cancel
 * too, and Level 4 still holds it. The first approval is "the department's head and Level 11, both"; the check below counts whole choices. What is still checked
 * here is that somebody other than the asker can approve (lib/invoicing/approvers.ts).
 * Kept free of Next.js imports.
 */
import { eq } from "drizzle-orm";
import { noOtherApproverNotice } from "@/lib/invoicing/approvers";
import type { Tx } from "./client";
import { raiseFlow, type RaiseInput } from "./flow-writer";
import { loadDirectory } from "./org-writer";
import { UserFacingError } from "./quote-writer";
import { approvalRules } from "./schema";

export const CANCEL_RULE_KEY = "invoice_or_order_cancel";

export async function raiseCancelRequest(tx: Tx, input: Omit<RaiseInput, "ruleKey" | "checkRequester">) {
  const [rule] = await tx.select({ first: approvalRules.firstApprovers, final: approvalRules.finalApprovers }).from(approvalRules).where(eq(approvalRules.key, CANCEL_RULE_KEY));
  if (!rule) throw new UserFacingError("This kind of approval is not in the approval table.");
  const notice = noOtherApproverNotice(rule, input.deptCode ?? null, input.requestedBy, await loadDirectory(tx));
  if (notice) throw new UserFacingError(notice);
  return raiseFlow(tx, { ...input, ruleKey: CANCEL_RULE_KEY, checkRequester: false });
}
