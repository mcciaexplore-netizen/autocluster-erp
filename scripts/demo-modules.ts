/**
 * The four merged modules' demo data, for db:reset and db:seed, run after the demo users exist (it needs their sign-ins).
 * Payment Desk and HR Studio get sample data; Approvals gets its starting lists (expense and HR request types) and follows the ERP's
 * departments and branches. Audio Translation keeps nothing in the database.
 */
import type { DB } from "../db/client";
import { ensureFoundation } from "../db/org-writer";
import { loadApprovalsDemo, loadApprovalsLists } from "./demo-approvals";
import { loadCrm3Demo } from "./demo-crm3";
import { loadHrDemo } from "./demo-hr";
import { loadLabDemo } from "./demo-lab";
import { loadPaymentDeskDemo } from "./demo-payment-desk";
import { loadProjectsDemo } from "./demo-projects";
import { loadQuotesDemo } from "./demo-quotes";

export async function loadModuleDemos(db: DB, url: string, log: (m: string) => void) {
  // The office departments (Admin, Accounts, HR...) are ACDRI's own list, with the approval table: lib/org/departments.ts.
  await ensureFoundation(db);
  await loadPaymentDeskDemo(db, log);
  await loadApprovalsLists(db, log);
  await loadApprovalsDemo(db, log);
  await loadHrDemo(db, url, log);
  // CRM (Module 3): companies, certificates, NDAs, ACDRI's stages and two running projects. After the demo enquiries exist.
  await loadCrm3Demo(db, log);
  // Quotations (Module 4): facility lists, rate cards, two quotations on ACDRI's sheet, a Test Request Form. After the CRM demo.
  await loadQuotesDemo(db, log);
  // Projects (Module 5): made-up projects at every column of the Project board, in-house and outsourced. After the Quotations demo.
  await loadProjectsDemo(db, log);
  // Lab work (Module 6): job cards, data sheets and test reports in every state. After the Projects demo.
  await loadLabDemo(db, log);
}
