/**
 * Asking to cancel an invoice or a sales order (approval table row 5) from Invoicing. The table lists Level 4 as the asker, but Invoicing
 * lets Level 3 and Level 11 ask too (it checks invoicing.cancel and the department itself), so the table cannot refuse them. What it must
 * still guarantee is that the request can be decided: nobody approves their own request, and nobody gives both approvals of one request.
 * A Level 11 person who is the only one at Level 11 would otherwise ask and then wait for ever for an approval they may not give.
 * Plain functions: no database, safe in tests.
 */
import { startStage } from "@/lib/flow/flow";
import { resolveApprovers, type Directory } from "@/lib/org/approval-table";

/** The plain notice to show the asker, or null when the request can be decided by somebody other than them. */
export function noOtherApproverNotice(rule: { first: readonly string[]; final: readonly string[] }, deptCode: string | null, askerId: string, dir: Directory): string | null {
  const others = (tokens: readonly string[]) => resolveApprovers(tokens, { deptCode }, dir).userIds.filter((id) => id !== askerId);
  const firstStage = startStage(rule.first) === "FIRST";
  const first = firstStage ? others(rule.first) : [];
  const final = others(rule.final);
  const hint = "Ask your admin to assign another person (Settings > Organisation).";
  if (firstStage && !first.length) {
    return `Nobody can give the first approval of this request except you, and nobody approves their own request, so no other approver exists. ${hint}`;
  }
  if (rule.final.length && !final.length) {
    return `Nobody can give the final approval of this request except you, and nobody approves their own request, so no other approver exists. ${hint}`;
  }
  // The first and the final approval must come from two different people.
  if (firstStage && rule.final.length && !first.some((f) => final.some((g) => g !== f))) {
    return `Only one person other than you could approve this, and the first and the final approval cannot come from the same person, so no other approver exists. ${hint}`;
  }
  return null;
}
