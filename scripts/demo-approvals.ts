/**
 * Approvals' starting lists (the original App Hub's seed scripts: 20 expense types and 26 HR request types), and its Departments and
 * Branches brought in line with the ERP's (Settings > Lists). Safe to run more than once: a name already there is left as it is.
 * Used by db:reset and db:seed (demo), and by the Approvals database test.
 */
import type { DB } from "../db/client";
import { aprCategories, aprHrCategories } from "../db/schema-approvals";
import { syncApprovalsLists } from "../lib/shared-lists/approvals-sync";

export const EXPENSE_TYPES = [
  "Maintenance", "Travel", "Accommodation", "Transportation", "Purchase / Procurement", "Office Supplies", "IT Support", "Equipment Repair",
  "Administrative Expenses", "Reimbursement", "Advance Payment", "Vendor Payment", "Event / Meeting Expenses", "Training & Development",
  "Marketing & Advertising", "Printing & Stationery", "Housekeeping", "Facility Management", "Utilities", "Miscellaneous Expenses",
];

export const HR_REQUEST_TYPES = [
  "Recruitment Expenses", "Employee Onboarding Expenses", "Training & Development Expenses", "Employee Welfare Expenses", "Staff Refreshments",
  "Employee Engagement Expenses", "Team Building Activities", "Employee Travel Expenses", "Employee Accommodation Expenses", "Relocation Expenses",
  "Medical Expenses", "Health Check-up Expenses", "Employee Insurance Expenses", "Uniform & Dress Code Expenses", "Employee ID Card Expenses",
  "Rewards & Recognition Expenses", "Festival Celebration Expenses", "Employee Gifts", "Staff Event Expenses", "HR Consultancy Expenses",
  "Background Verification Expenses", "Job Portal & Recruitment Advertising Expenses", "Employee Reimbursement", "Staff Transportation Expenses",
  "HR Software & Subscription Expenses", "Miscellaneous HR Expenses",
];

export async function loadApprovalsLists(db: DB, log: (m: string) => void = () => {}) {
  await db.insert(aprCategories).values(EXPENSE_TYPES.map((name, i) => ({ name, sort: (i + 1) * 10 }))).onConflictDoNothing();
  await db.insert(aprHrCategories).values(HR_REQUEST_TYPES.map((name, i) => ({ name, sort: (i + 1) * 10 }))).onConflictDoNothing();
  await syncApprovalsLists(db);
  log("Approvals: expense types, HR request types, and departments and branches from the ERP lists.");
}
