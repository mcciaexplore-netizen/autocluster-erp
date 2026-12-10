/**
 * Payment Desk demo data, for db:reset and db:seed (demo mode only), run after the demo users exist.
 * One organisation for the demo company; every demo user is a member, with the organisation role that matches their ERP role
 * (Admin: Organisation Administrator, Manager: Recommending Authority, Accounts: Finance, everyone else: Employee), so each
 * "Try it as" role opens the Payment Desk with something to do. Sample requests sit at each step of the standard workflow.
 * Plain script: no Next.js imports, and no files (the sample requests have no attachments).
 */
import { randomBytes } from "node:crypto";
import { asc, eq, inArray, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { demoEmail } from "../db/demo-users";
import { allocateRequestSerial } from "../db/payadv/serial-writer";
import { attachMember, createOrganization } from "../db/payadv/org-writer";
import { appUsers } from "../db/schema";
import * as pa from "../db/schema-payadv";
import type { PaRequestType } from "../lib/payadv/permissions";

const DEPARTMENTS = ["Administration", "Accounts", "Sales", "Operations", "Stores"];
const BRANCHES = ["Head office", "Plant"];
const DESIGNATIONS = ["Manager", "Executive", "Engineer", "Officer"];
const VENDORS = [
  { companyName: "Sharma Printers", contactPerson: "Rakesh Sharma", contactPhone: "9822000101", address: "Shivajinagar, Pune", isMsme: true },
  { companyName: "Precision Tools Pvt Ltd", contactPerson: "Anita Rao", contactPhone: "9822000102", address: "Bhosari MIDC, Pune", isMsme: false },
  { companyName: "Green Leaf Caterers", contactPerson: "Farhan Shaikh", contactPhone: "9822000103", address: "Kothrud, Pune", isMsme: true },
];

/** Who holds which organisation role, by their demo name (people not listed are Employees). */
const ORG_ROLE: Record<string, string> = { "Demo Admin": "ORG_ADMIN", "Sunita Joshi": "AUTHORITY", "Vikram Shah": "FINANCE_ALL" };
const STAFF: [name: string, dept: string, designation: string][] = [
  ["Sunita Joshi", "Administration", "Manager"],
  ["Vikram Shah", "Accounts", "Officer"],
  ["Neha Kulkarni", "Sales", "Executive"],
  ["Meera Iyer", "Operations", "Engineer"],
  ["Sanjay More", "Stores", "Officer"],
];

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export async function loadPaymentDeskDemo(db: DB, log: (m: string) => void = () => {}) {
  const [{ orgName }] = (await db.execute<{ orgName: string }>(sql`select org_name as "orgName" from settings where id = 1`)).rows;
  const org = await createOrganization(db, { name: orgName || "Demo Company", code: "DEMO", address: "Pune, Maharashtra", letterheadTitle: "Payment Advice" });
  const orgId = org.id;
  const roles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, orgId));
  const roleId = (key: string) => roles.find((r) => r.key === key)!.id;

  const depts = await db.insert(pa.paDepartments).values(DEPARTMENTS.map((name, i) => ({ orgId, name, sortOrder: i + 1 }))).returning();
  const branches = await db.insert(pa.paBranches).values(BRANCHES.map((name, i) => ({ orgId, name, sortOrder: i + 1 }))).returning();
  const designations = await db.insert(pa.paDesignations).values(DESIGNATIONS.map((name, i) => ({ orgId, name, sortOrder: i + 1 }))).returning();
  const byName = <T extends { name: string; id: string }>(rows: T[], name: string) => rows.find((r) => r.name === name)!.id;
  const staff = await db
    .insert(pa.paEmployees)
    .values(STAFF.map(([fullName, dept, desig]) => ({ orgId, fullName, email: demoEmail(fullName), departmentId: byName(depts, dept), branchId: branches[0].id, designationId: byName(designations, desig) })))
    .returning();
  const staffId = (name: string) => staff.find((s) => s.fullName === name)!.id;
  const [authority] = await db.insert(pa.paAuthorities).values({ orgId, name: "Sunita Joshi", email: demoEmail("Sunita Joshi"), employeeId: staffId("Sunita Joshi") }).returning();
  await db.insert(pa.paEmployeeAuthorities).values(staff.filter((s) => s.fullName !== "Sunita Joshi").map((s) => ({ orgId, employeeId: s.id, authorityId: authority.id, sortOrder: 1 })));
  const vendors = await db.insert(pa.paVendors).values(VENDORS.map((v) => ({ orgId, ...v, email: `accounts@${v.companyName.toLowerCase().replace(/[^a-z]+/g, "")}.example` }))).returning();

  // Every demo user who can sign in joins the organisation.
  const people = await db.select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email }).from(appUsers).where(eq(appUsers.canSignIn, true));
  const memberIds: Record<string, string> = {};
  for (const p of people) {
    const key = ORG_ROLE[p.name] ?? "EMPLOYEE";
    memberIds[p.name] = await attachMember(db, orgId, p.id, {
      roleIds: [roleId(key)],
      authorityId: key === "AUTHORITY" ? authority.id : null,
      employeeId: staff.find((s) => s.fullName === p.name)?.id ?? null,
    });
  }

  // The standard workflow of each request type, as the plan a request carries.
  const workflows = await db.select().from(pa.paWorkflows).where(eq(pa.paWorkflows.orgId, orgId));
  const stages = await db.select().from(pa.paWorkflowStages).where(inArray(pa.paWorkflowStages.workflowId, workflows.map((w) => w.id))).orderBy(asc(pa.paWorkflowStages.position));
  const planFor = (type: PaRequestType) => {
    const wf = workflows.find((w) => w.requestType === type)!;
    return { workflowId: wf.id, stagePlan: stages.filter((s) => s.workflowId === wf.id).map((s) => ({ id: s.id, position: s.position, kind: s.kind, name: s.name })) as pa.StagePlanItem[] };
  };

  type Sample = { type: PaRequestType; mode: "NEFT" | "CASH"; by: string; dept: string; vendor?: number; payee?: string; amount: string; nature: string; ago: number; step: "AUTHORITY" | "RECEIVE" | "VERIFY" | "PAYMENT" | "PAID" | "SENT_BACK" };
  const SAMPLES: Sample[] = [
    { type: "PAYMENT_ADVICE", mode: "NEFT", by: "Neha Kulkarni", dept: "Sales", vendor: 0, amount: "18500.00", nature: "Brochure printing for the trade fair", ago: 1, step: "AUTHORITY" },
    { type: "PAYMENT_ADVICE", mode: "NEFT", by: "Meera Iyer", dept: "Operations", vendor: 1, amount: "42000.00", nature: "Cutting tools for the CNC machines", ago: 4, step: "RECEIVE" },
    { type: "PAYMENT_ADVICE", mode: "NEFT", by: "Sanjay More", dept: "Stores", vendor: 1, amount: "9800.00", nature: "Measuring gauges", ago: 7, step: "PAYMENT" },
    { type: "PAYMENT_ADVICE", mode: "NEFT", by: "Neha Kulkarni", dept: "Sales", vendor: 2, amount: "26500.00", nature: "Lunch for the customer meet", ago: 15, step: "PAID" },
    { type: "CASH_VOUCHER", mode: "CASH", by: "Sanjay More", dept: "Stores", payee: "Local courier", amount: "1250.00", nature: "Courier charges", ago: 3, step: "SENT_BACK" },
    { type: "REIMBURSEMENT", mode: "NEFT", by: "Meera Iyer", dept: "Operations", payee: "Meera Iyer", amount: "3400.00", nature: "Travel to a customer site", ago: 2, step: "AUTHORITY" },
  ];
  for (const s of SAMPLES) {
    const at = daysAgo(s.ago);
    const v = s.vendor === undefined ? null : vendors[s.vendor];
    await db.transaction(async (tx) => {
      const { serialNo, financialYear } = await allocateRequestSerial(tx, { orgId, requestType: s.type, paymentMode: s.mode, date: at });
      const after = (h: number) => new Date(at.getTime() + h * 3_600_000);
      const recommended = s.step !== "AUTHORITY" && s.step !== "SENT_BACK";
      await tx.insert(pa.paRequests).values({
        orgId,
        requestType: s.type,
        serialNo,
        financialYear,
        status: s.step === "PAID" ? "APPROVED" : s.step === "SENT_BACK" ? "SENT_BACK" : "SUBMITTED",
        formDate: isoDay(at),
        vendorId: v?.id ?? null,
        payeeName: v?.companyName ?? s.payee!,
        payeeAddress: v?.address ?? "Pune",
        billNo: `INV-${serialNo.slice(-4)}`,
        billDate: isoDay(at),
        amount: s.amount,
        natureOfExpenditure: s.nature,
        paymentMode: s.mode,
        cashVoucherNo: s.mode === "CASH" ? serialNo : null,
        submittedByName: s.by,
        submittedByEmail: demoEmail(s.by),
        submittedByDepartment: s.dept,
        branch: BRANCHES[0],
        submittedByMemberId: memberIds[s.by] ?? null,
        recommendingAuthorityId: authority.id,
        submittedAt: at,
        authorityToken: randomBytes(32).toString("base64url"),
        authorityTokenExpiresAt: after(24 * 14),
        authorityApprovedAt: recommended ? after(3) : null,
        financeReceivedAt: ["VERIFY", "PAYMENT", "PAID"].includes(s.step) ? after(24) : null,
        verifiedAt: ["PAYMENT", "PAID"].includes(s.step) ? after(30) : null,
        verifiedBy: ["PAYMENT", "PAID"].includes(s.step) ? "Vikram Shah" : null,
        paymentDoneAt: s.step === "PAID" ? after(48) : null,
        paymentDoneBy: s.step === "PAID" ? "Vikram Shah" : null,
        approvedAt: s.step === "PAID" ? after(48) : null,
        approvedByName: s.step === "PAID" ? "Vikram Shah" : null,
        totalPaid: s.step === "PAID" ? s.amount : "0",
        sentBackAt: s.step === "SENT_BACK" ? after(26) : null,
        adminRemarks: s.step === "SENT_BACK" ? "Please attach the courier receipt." : null,
        ...planFor(s.type),
      });
    });
  }
  log(`Payment Desk: ${org.name} (code DEMO), ${people.length} members, ${vendors.length} vendors, ${SAMPLES.length} sample requests.`);
  return { orgId };
}
