/**
 * The four merged modules' demo data, for db:reset and db:seed, run after the demo users exist (it needs their sign-ins).
 * Payment Desk and HR Studio get sample data; Approvals gets its starting lists (expense and HR request types) and follows the ERP's
 * departments and branches. Audio Translation keeps nothing in the database.
 */
import type { DB } from "../db/client";
import { departments } from "../db/schema";
import { loadApprovalsDemo, loadApprovalsLists } from "./demo-approvals";
import { loadHrDemo } from "./demo-hr";
import { loadPaymentDeskDemo } from "./demo-payment-desk";

/** Office departments (not labs): used by people, HR, Approvals and Payment Desk, never in the lab screens. */
const OFFICE_DEPARTMENTS = [
  { code: "ADM", name: "Administration", description: "Office administration", sortOrder: 20, isLab: false },
  { code: "FIN", name: "Finance", description: "Accounts and finance", sortOrder: 21, isLab: false },
  { code: "HRD", name: "Human Resources", description: "People and HR", sortOrder: 22, isLab: false },
];

export async function loadModuleDemos(db: DB, url: string, log: (m: string) => void) {
  await db.insert(departments).values(OFFICE_DEPARTMENTS).onConflictDoNothing();
  await loadPaymentDeskDemo(db, log);
  await loadApprovalsLists(db, log);
  await loadApprovalsDemo(db, log);
  await loadHrDemo(db, url, log);
}
