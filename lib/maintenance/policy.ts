/**
 * What the hard-block policy does for a machine with no valid calibration on the test date. Lab work reads it only while Maintenance is
 * switched on and the policy is not OFF; with OFF (or Maintenance off) Lab work behaves exactly as it always did.
 */
import type { Policy } from "./states";

export interface PolicyView {
  /** Lab work's own rule applies (nothing of Maintenance's policy is in force). */
  labRulesOnly: boolean;
  /** Picking the machine, and authorising a report that uses it, is refused. */
  block: boolean;
  /** A warning is shown and the authoriser must record a reason. */
  askReason: boolean;
}

export function policyView(maintenanceOn: boolean, policy: Policy): PolicyView {
  if (!maintenanceOn || policy === "OFF") return { labRulesOnly: true, block: false, askReason: false };
  return policy === "BLOCK" ? { labRulesOnly: false, block: true, askReason: false } : { labRulesOnly: false, block: false, askReason: true };
}

/** Said when the policy is Block and someone picks or authorises a machine that is not in calibration. */
export const blockedMessage = (problems: string[]) => `Not allowed: ${problems.join(" ")} Maintenance's policy (Settings > Maintenance) does not allow a machine without a valid calibration to be used. Record its calibration first.`;
