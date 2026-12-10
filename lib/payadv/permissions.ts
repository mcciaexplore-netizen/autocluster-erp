/**
 * Payment Desk permissions INSIDE an organisation (pure: used by the app, the seed and the tests).
 *
 * ERP1's own permission system only decides who sees the module at all (`payadv.access`) and who
 * may create organisations (`payadv.platform`). What a person may do inside their organisation is
 * decided by the organisation's own roles (pa_roles), which hold the keys below. The roles that
 * are seeded for a new organisation reproduce the roles of the original Payment Advice
 * application; the organisation can rename, change or add to them.
 */
export const PA_PERMISSIONS = {
  // Submitting and looking at one's own work
  "submit.create": { group: "Submitting", label: "Submit Payment Advice, Cash Voucher, Reimbursement and Refund requests" },
  "view.own": { group: "Submitting", label: "See their own submissions" },
  "view.branch": { group: "Team dashboard", label: "See all submissions of their branch (read only)" },
  "view.department": { group: "Team dashboard", label: "See all submissions of their department (read only)" },
  // Recommending authority
  "authority.act": { group: "Approvals", label: "Act as a Recommending Authority: recommend, send back or reject requests in their queue" },
  "approval.act": { group: "Approvals", label: "Act on the approval levels assigned to them" },
  // Finance
  "finance.view": { group: "Finance", label: "Open the Finance dashboard and see all requests" },
  "finance.receive": { group: "Finance", label: "Mark requests Received & In Process" },
  "finance.verify": { group: "Finance", label: "Verify requests" },
  "finance.reject": { group: "Finance", label: "Send requests back and reject them" },
  "finance.pay_neft": { group: "Finance", label: "Record NEFT payments, save the payable calculation and settle GST" },
  "finance.pay_cash": { group: "Finance", label: "Mark Cash Vouchers as paid" },
  "finance.bulk": { group: "Finance", label: "Use the bulk Received / Verified / Payment actions" },
  "finance.export": { group: "Finance", label: "Download Excel exports and PDFs of any request" },
  "refunds.view": { group: "Finance", label: "See all refund requests" },
  // Masters
  "vendors.manage": { group: "Masters", label: "Add and change vendors and review vendor requests" },
  "staff.manage": { group: "Masters", label: "Manage the staff roster and Recommending Authorities" },
  // Back office
  "org.settings": { group: "Back office", label: "Change the organisation's details, numbering, documents and lists" },
  "org.users": { group: "Back office", label: "Add and change users, roles and access" },
  "org.workflows": { group: "Back office", label: "Set up approval workflows" },
  "org.audit": { group: "Back office", label: "See the audit log" },
} as const satisfies Record<string, { group: string; label: string }>;

export type PaPermission = keyof typeof PA_PERMISSIONS;
export const ALL_PA_PERMISSIONS = Object.keys(PA_PERMISSIONS) as PaPermission[];
export const PA_PERMISSION_GROUPS = [...new Set(ALL_PA_PERMISSIONS.map((p) => PA_PERMISSIONS[p].group))];
export const isPaPermission = (v: string): v is PaPermission => v in PA_PERMISSIONS;

export interface PaRoleTemplate {
  key: string;
  name: string;
  description: string;
  permissions: PaPermission[];
  /** "branch" / "department": the role is limited to one branch / department chosen when it is given to a person. */
  dashboardScope: "branch" | "department" | null;
}

const FINANCE_COMMON: PaPermission[] = ["submit.create", "view.own", "finance.view", "finance.receive", "finance.verify", "finance.reject", "finance.bulk", "finance.export", "refunds.view", "vendors.manage", "staff.manage"];

/** The roles of the original application, plus an organisation administrator. Seeded for every new organisation. */
export const DEFAULT_PA_ROLES: PaRoleTemplate[] = [
  { key: "ORG_ADMIN", name: "Organisation Administrator", description: "Everything in the Payment Desk, including users, workflows and settings.", permissions: [...ALL_PA_PERMISSIONS], dashboardScope: null },
  { key: "FINANCE_ALL", name: "Finance Admin (all)", description: "Full Finance access: NEFT and Cash payments, masters, exports.", permissions: [...FINANCE_COMMON, "finance.pay_neft", "finance.pay_cash", "org.audit"], dashboardScope: null },
  { key: "FINANCE_NEFT", name: "Finance (Payment Advice / NEFT)", description: "Finance for NEFT Payment Advices: records NEFT payments and GST settlement.", permissions: [...FINANCE_COMMON, "finance.pay_neft"], dashboardScope: null },
  { key: "FINANCE_CASH", name: "Finance (Cash Voucher)", description: "Finance for Cash Vouchers: marks them paid.", permissions: [...FINANCE_COMMON, "finance.pay_cash"], dashboardScope: null },
  { key: "AUTHORITY", name: "Recommending Authority", description: "Recommends, sends back or rejects the requests addressed to them.", permissions: ["submit.create", "view.own", "authority.act", "approval.act"], dashboardScope: null },
  { key: "BRANCH", name: "Branch dashboard", description: "Read-only view of one branch's submissions.", permissions: ["submit.create", "view.own", "view.branch"], dashboardScope: "branch" },
  { key: "DEPARTMENT", name: "Department dashboard", description: "Read-only view of one department's submissions.", permissions: ["submit.create", "view.own", "view.department"], dashboardScope: "department" },
  { key: "EMPLOYEE", name: "Employee", description: "Submits requests and sees their own submissions.", permissions: ["submit.create", "view.own"], dashboardScope: null },
];

const roleKeys = (key: string) => DEFAULT_PA_ROLES.find((r) => r.key === key)!.permissions;

/**
 * ERPOne: the ERP permissions (Settings > Roles) that give a member of an organisation the same rights as one of the organisation's
 * own roles, so access to every module is given in one place. The person must still belong to the organisation; the organisation's
 * own roles keep working beside these. Branch and department dashboards (one branch or department each), and the separate
 * bank-transfer / cash Finance roles, stay organisation roles only.
 */
export const ERP_PA_GRANTS: Record<"payadv.authority" | "payadv.finance" | "payadv.setup", readonly PaPermission[]> = {
  "payadv.authority": roleKeys("AUTHORITY"),
  "payadv.finance": roleKeys("FINANCE_ALL"),
  "payadv.setup": ["submit.create", "view.own", "org.settings", "org.users", "org.workflows", "org.audit", "staff.manage", "vendors.manage"],
};

/** The ERP1 role every Payment Desk person gets (it carries only `payadv.access`). */
export const PAYDESK_ERP_ROLE = "Payment Desk";

/** Request types: what each one is called and how it is numbered by default (the organisation can change both). */
export const PA_REQUEST_TYPES = ["PAYMENT_ADVICE", "CASH_VOUCHER", "REIMBURSEMENT", "REFUND"] as const;
export type PaRequestType = (typeof PA_REQUEST_TYPES)[number];
export const isPaRequestType = (v: string): v is PaRequestType => (PA_REQUEST_TYPES as readonly string[]).includes(v);

export const DEFAULT_REQUEST_TYPE_LABELS: Record<PaRequestType, string> = {
  PAYMENT_ADVICE: "Payment Advice",
  CASH_VOUCHER: "Cash Voucher",
  REIMBURSEMENT: "Staff Reimbursement",
  REFUND: "Third Party Refund",
};

/** Default number prefixes. `{org}` is replaced by the organisation code: ACME gives ACME/2026-27/0001 and CASH/ACME/2026-27/0001. */
export const DEFAULT_SERIAL_PREFIX: Record<PaRequestType, string> = {
  PAYMENT_ADVICE: "{org}",
  CASH_VOUCHER: "CASH/{org}",
  REIMBURSEMENT: "{org}",
  REFUND: "REF/{org}",
};

/** Counter series. A Reimbursement is numbered in the NEFT or Cash series of its payment mode, as in the original. */
export type PaSeries = "PAYMENT_ADVICE" | "CASH_VOUCHER" | "REFUND";

export function hasPaPermission(perms: ReadonlySet<string> | readonly string[], perm: PaPermission | PaPermission[]): boolean {
  const set = perms instanceof Set ? perms : new Set(perms);
  return (Array.isArray(perm) ? perm : [perm]).some((p) => set.has(p));
}
