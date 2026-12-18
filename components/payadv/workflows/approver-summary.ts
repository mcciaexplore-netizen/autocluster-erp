import type { WorkflowDetailStage } from "@/db/payadv/workflow-writer";

/** Who approves at an approval level, in plain words (for the editor and the list). */
export function approverSummary(s: Pick<WorkflowDetailStage, "approverMode" | "approverMemberName" | "approverRoleName" | "alternateMemberName" | "alternateMemberId">): string {
  let who: string;
  switch (s.approverMode) {
    case "USER":
      who = s.approverMemberName ?? "A person who is no longer available";
      break;
    case "ROLE":
      who = s.approverRoleName ? `Anyone with the role "${s.approverRoleName}"` : "A role that no longer exists";
      break;
    case "REPORTING_MANAGER":
      who = "The submitter's reporting manager";
      break;
    case "DEPARTMENT_HEAD":
      who = "The head of the submitter's department";
      break;
    default:
      who = "Nobody chosen yet";
  }
  return s.alternateMemberId ? `${who}. Alternate: ${s.alternateMemberName ?? "a person who is no longer available"}` : who;
}
