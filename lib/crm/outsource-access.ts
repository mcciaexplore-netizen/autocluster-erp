import { can, type Grants } from "@/lib/auth/can";

/**
 * Who may mark an enquiry Lost when every vendor said no: whoever signs off the feasibility result in the enquiry's department, that is the
 * checker (Assistant Manager, lab.review) and the approver (HOD, lab.authorise). No new right. A right held for some departments only works
 * for an enquiry that has one of them. Pure, so the page and the action ask the same question.
 */
export function mayDecideFeasibility(who: { grants: Grants } | null | undefined, deptCodes: string[]): boolean {
  return can(who, "lab.review", { dept: deptCodes }) || can(who, "lab.authorise", { dept: deptCodes });
}
