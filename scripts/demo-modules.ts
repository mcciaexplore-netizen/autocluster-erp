/**
 * The four merged modules' demo data, for db:reset and db:seed, run after the demo users exist (it needs their sign-ins).
 * Payment Desk and HR Studio get sample data; Approvals gets its starting lists (expense and HR request types) and follows the ERP's
 * departments and branches. Audio Translation keeps nothing in the database.
 */
import type { DB } from "../db/client";
import { loadApprovalsLists } from "./demo-approvals";
import { loadHrDemo } from "./demo-hr";
import { loadPaymentDeskDemo } from "./demo-payment-desk";

export async function loadModuleDemos(db: DB, url: string, log: (m: string) => void) {
  await loadPaymentDeskDemo(db, log);
  await loadApprovalsLists(db, log);
  await loadHrDemo(db, url, log);
}
