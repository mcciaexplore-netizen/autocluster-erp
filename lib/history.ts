/**
 * The History pop-up (ACDRI's "rules that apply everywhere"): everything the Activity log holds about one record, newest first,
 * with who did it, when, what changed and the reason given.
 *
 * Who may see a record's history is decided here, per kind of record (HISTORY_KINDS): the same permission that lets them see the
 * record itself. A kind that is not listed is refused, so a module adds its own kind when it uses the pop-up. Kinds whose records
 * are limited to a person's own departments (enquiries) are added together with the record-level check they need.
 * Plain data: safe in the browser, the server and the tests.
 */
import type { Permission } from "@/lib/auth/permissions";

export interface HistoryKind {
  /** Any one of these lets the person see the history. */
  perms: Permission[];
  /** What the pop-up calls the record, e.g. "Approval table row". */
  label: string;
}

export const HISTORY_KINDS: Record<string, HistoryKind> = {
  approval_rule: { perms: ["org.setup"], label: "Approval table row" },
  department: { perms: ["org.setup"], label: "Department" },
  org_leaders: { perms: ["org.setup"], label: "AGM, MD and HR & Admin head" },
  org_setting: { perms: ["org.setup"], label: "Organisation setting" },
  // CRM (Module 3). An enquiry's history is also limited to the departments the person works in: see lib/actions/history.ts.
  crm_company: { perms: ["crm.view"], label: "Company" },
  lead: { perms: ["crm.view"], label: "Enquiry" },
  // Quotations (Module 4) and the approval flow.
  quotation: { perms: ["quotes.view"], label: "Quotation" },
  flow_request: { perms: ["org.requests"], label: "Approval request" },
  // Projects (Module 5).
  project: { perms: ["projects.view"], label: "Project" },
  project_plan: { perms: ["projects.view"], label: "Plan" },
  project_challan: { perms: ["projects.view"], label: "Challan" },
  inward_entry: { perms: ["projects.view"], label: "Inward entry" },
  project_delivery: { perms: ["projects.view"], label: "Delivery" },
  // Lab work (Module 6).
  lab_feasibility: { perms: ["lab.view"], label: "Feasibility form" },
  lab_job_card: { perms: ["lab.view"], label: "Job card" },
  lab_sheet: { perms: ["lab.view"], label: "Data sheet" },
  lab_report: { perms: ["lab.view"], label: "Test report" },
  // Invoicing (Module 7). A person limited to their own departments (a head of department) sees only those departments' sales orders and invoices: see lib/actions/history.ts.
  invoice_setting: { perms: ["invoicing.settings"], label: "Invoicing setting" },
  sales_order: { perms: ["invoicing.view"], label: "Sales order" },
  invoice_doc: { perms: ["invoicing.view"], label: "Invoice" },
  // Purchase (Module 8).
  pur_vendor: { perms: ["purchase.view"], label: "Vendor" },
  // A request's history is also limited to the requests the person may see: see lib/actions/history.ts.
  pur_request: { perms: ["purchase.view"], label: "Purchase request" },
  pur_pcs: { perms: ["purchase.view"], label: "PCS" },
  pur_order: { perms: ["purchase.view"], label: "Purchase order" },
  pur_grn: { perms: ["purchase.view"], label: "Goods receipt" },
  pur_enquiry: { perms: ["purchase.view"], label: "Vendor enquiry" },
  pur_setting: { perms: ["purchase.settings"], label: "Purchase setting" },
};

export const isHistoryKind = (k: string): boolean => Object.prototype.hasOwnProperty.call(HISTORY_KINDS, k);

export interface HistoryEntry {
  id: number;
  /** ISO time. */
  at: string;
  /** Who did it ("System" when nobody was signed in). */
  who: string;
  action: string;
  /** What changed, with the reason in it. */
  summary: string;
}
