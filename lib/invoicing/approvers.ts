/**
 * Asking to cancel an invoice or a sales order (approval table row 5) from Invoicing. The table lists Level 4 as the asker, but Invoicing
 * lets Level 3 and Level 11 ask too (it checks invoicing.cancel and the department itself), so the table cannot refuse them. What it must
 * still guarantee is that the request can be decided: nobody approves their own request, and nobody gives both approvals of one request.
 * A Level 11 person who is the only one at Level 11 would otherwise ask and then wait for ever for an approval they may not give.
 * The first approval is now "the head of the department and Level 11, both" (two different people), so the check looks at whole choices,
 * not just at who is named somewhere in the cell.
 * Plain functions: no database, safe in tests.
 */
import { startStage } from "@/lib/flow/flow";
import { approverSets, type Directory } from "@/lib/org/approval-table";

/** The plain notice to show the asker, or null when the request can be decided by somebody other than them. */
export function noOtherApproverNotice(rule: { first: readonly string[]; final: readonly string[] }, deptCode: string | null, askerId: string, dir: Directory): string | null {
  const others = (tokens: readonly string[]) => approverSets(tokens, { deptCode }, dir, new Set([askerId]));
  const firstStage = startStage(rule.first) === "FIRST";
  const first = firstStage ? others(rule.first) : [];
  const final = others(rule.final);
  const hint = "Ask your admin to assign another person (Settings > Organisation).";
  if (firstStage && !first.length) {
    if (rule.first.every((t) => t.includes("+"))) {
      return `The first approval of this request needs two different people (${rule.first.map((t) => t.split("+").map(partName).join(" and ")).join("; or ")}), and nobody approves their own request, so without you there are not enough people to give it: no other approver exists. ${hint}`;
    }
    return `Nobody can give the first approval of this request except you, and nobody approves their own request, so no other approver exists. ${hint}`;
  }
  if (rule.final.length && !final.length) {
    return `Nobody can give the final approval of this request except you, and nobody approves their own request, so no other approver exists. ${hint}`;
  }
  // The first and the final approval must come from different people: nobody in a way of meeting the first step may be needed for the final.
  if (firstStage && rule.final.length && !first.some((f) => final.some((g) => g.every((x) => !f.includes(x))))) {
    return `Not enough people other than you could approve this: the first and the final approval cannot come from the same person, so no other approver exists. ${hint}`;
  }
  return null;
}

/** "dept_head" and "level:11" as staff read them, for the notice above. */
const partName = (p: string): string => (p === "dept_head" ? "the head of the department" : /^level:(\d+)$/.test(p) ? `Level ${p.slice(6)}` : p === "agm" ? "the AGM" : p === "md" ? "the MD" : p);
