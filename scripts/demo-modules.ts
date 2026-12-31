/**
 * The merged modules' demo data. Used by db:reset and db:seed (run after the demo users exist: it needs their sign-ins) and by the
 * demo:load top-up (scripts/demo-load.ts), which can be run again and again on a database that already holds data.
 * Payment Desk and HR Studio get sample data; Approvals gets its starting lists (expense and HR request types) and follows the ERP's
 * departments and branches. Audio Translation keeps nothing in the database.
 *
 * Every loader follows the rules in scripts/demo-kit.ts: it adds only its own rows (found by name), never deletes or updates what it did
 * not make, and never overwrites a setting that has a value. `{ dryRun: true }` only looks and says what would be added.
 * `{ fresh: true }` (db:reset, db:seed) is for a database just emptied, where the few set-up steps that change existing rows may run.
 */
import type { DB } from "../db/client";
import { ensureRequestCategories } from "../db/admin-request-writer";
import { ensureFoundation } from "../db/org-writer";
import { loadAdminDemo } from "./demo-admin";
import { loadApprovalsDemo, loadApprovalsLists } from "./demo-approvals";
import { loadCrm3Demo } from "./demo-crm3";
import { loadDashboardDemo } from "./demo-dashboard";
import { loadHrDemo } from "./demo-hr";
import { loadIncubationDemo } from "./demo-incubation";
import { loadInvoicingDemo } from "./demo-invoicing";
import { DemoRun, type DemoOptions } from "./demo-kit";
import { loadLevelDemo } from "./demo-levels";
import { loadLabDemo } from "./demo-lab";
import { loadMaintenanceDemo } from "./demo-maintenance";
import { loadPaymentDeskDemo } from "./demo-payment-desk";
import { loadProjectsDemo } from "./demo-projects";
import { loadPurchaseDemo } from "./demo-purchase";
import { loadTrainingDemo } from "./demo-training";
import { loadQuotesDemo } from "./demo-quotes";

export async function loadModuleDemos(db: DB, url: string, log: (m: string) => void, opts: DemoOptions = {}): Promise<DemoRun> {
  const run = new DemoRun(db, log, opts);
  // The office departments (Admin, Accounts, HR...) are ACDRI's own list, with the approval table: lib/org/departments.ts.
  if (!run.dryRun) await ensureFoundation(db);
  // Admin's five starting request categories (not demo data: db/manual/2026-12-admin-requests.sql adds them to every database that runs the SQL files; this is for one built from the schema alone).
  if (!run.dryRun) await ensureRequestCategories(db);
  // One made-up "Demo ..." person for each of the 13 authority levels (Issue #81): only added, never changed. After the departments exist.
  await loadLevelDemo(db, log, run);
  await loadPaymentDeskDemo(db, log, run);
  await loadApprovalsLists(db, log, run);
  await loadApprovalsDemo(db, log, run);
  await loadHrDemo(db, url, log, run);
  // CRM (Module 3): companies, certificates, NDAs, ACDRI's stages and two running projects. After the demo enquiries exist.
  await loadCrm3Demo(db, log, run);
  // Quotations (Module 4): facility lists, rate cards, two quotations on ACDRI's sheet, a Test Request Form. After the CRM demo.
  await loadQuotesDemo(db, log, run);
  // Projects (Module 5): made-up projects at every column of the Project board, in-house and outsourced. After the Quotations demo.
  await loadProjectsDemo(db, log, run);
  // Lab work (Module 6): job cards, data sheets and test reports in every state. After the Projects demo.
  await loadLabDemo(db, log, run);
  // Invoicing (Module 7): sales orders, invoices of every age, payments, a credit note, the outbox. After the demo users exist.
  await loadInvoicingDemo(db, log, run);
  // Purchase (Module 8): vendors in every state, requests in every state, a PCS of three suppliers, an order partly received and an emergency receipt.
  await loadPurchaseDemo(db, log, run);
  // Maintenance and calibration (Module 9): made-up machines in every status, requests, preventive tasks and two AMCs. After the Lab demo (its rate-card machines).
  await loadMaintenanceDemo(db, log, run);
  // Management dashboard (Module 11): made-up targets and budgets (not ACDRI's), and a payment advice linked to the demo order. After the Purchase and Payment Desk demos.
  await loadDashboardDemo(db, log, run);
  // Admin (Module 10, part 1): spaces, tenants, agreements, expenses, vendor bills and maintenance requests, all "Demo ...". After the Purchase demo (its vendors) and the demo users.
  await loadAdminDemo(db, log, run);
  // Skill Development (Module 10): a programme list, trainers and four programmes. After the demo people exist.
  await loadTrainingDemo(db, log, run);
  // Incubation (Module 10): enquiries, a jury, a mentor and two incubatees. After Skill Development.
  await loadIncubationDemo(db, log, run);
  return run;
}
