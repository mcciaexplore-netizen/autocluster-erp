import { isModuleEnabled } from "./approvals.manifest";

/**
 * Approvals is on by default. APPROVALS_ENABLED=false switches it off: every /approvals page and /api/approvals route returns 404 and the
 * host hides the Approval System item.
 */
export const approvalsEnabled = () => isModuleEnabled(process.env.APPROVALS_ENABLED);
