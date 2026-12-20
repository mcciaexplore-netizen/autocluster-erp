/**
 * Payment Desk demo data, run after the demo users exist (db:reset, db:seed and the demo:load top-up).
 * One organisation for the demo company; every demo user is a member, with the organisation role that matches their ERP role
 * (Admin: Organisation Administrator, Manager: Recommending Authority, Accounts: Finance, everyone else: Employee), so each
 * "Try it as" role opens the Payment Desk with something to do. Sample requests sit at each step of the standard workflow.
 * Plain script: no Next.js imports, and no files (the sample requests have no attachments).
 *
 * Safe to run again (see scripts/demo-kit.ts): the organisation is found by its code, the people, suppliers, authority and each sample
 * request by name, and only what is missing is added. A person who is already a member keeps their roles. The demo users' branch and
 * designation are filled in only on a database this run has just emptied (`fresh`).
 */
import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { DemoRun, runFor } from "./demo-kit";
import { demoEmail } from "../db/demo-users";
import { allocateRequestSerial } from "../db/payadv/serial-writer";
import { attachMember, createOrganization } from "../db/payadv/org-writer";
import { appUsers, branches as erpBranches, designations as erpDesignations, invSuppliers } from "../db/schema";
import * as pa from "../db/schema-payadv";
import { syncPaymentDeskLists } from "../lib/shared-lists/sync";
import type { PaRequestType } from "../lib/payadv/permissions";

const BRANCHES = ["Head office", "Plant"];
const DESIGNATIONS = ["Manager", "Executive", "Engineer", "Officer"];
const VENDORS = [
  { companyName: "Sharma Printers", contactPerson: "Rakesh Sharma", contactPhone: "9000100031", address: "Shivajinagar, Pune", isMsme: true },
  { companyName: "Precision Tools Pvt Ltd", contactPerson: "Anita Rao", contactPhone: "9000100032", address: "Bhosari MIDC, Pune", isMsme: false },
  { companyName: "Green Leaf Caterers", contactPerson: "Farhan Shaikh", contactPhone: "9000100033", address: "Kothrud, Pune", isMsme: true },
];

/** Who holds which organisation role, by their demo name (people not listed are Employees). */
const ORG_ROLE: Record<string, string> = { "Demo Admin": "ORG_ADMIN", "Sunita Joshi": "AUTHORITY", "Vikram Shah": "FINANCE_ALL" };
/** Demo designations by name (everyone else: Executive). The ERP's shared lists hold them (Settings > Lists). */
const DESIGNATION_OF: Record<string, string> = { "Demo Admin": "Manager", "Sunita Joshi": "Manager", "Vikram Shah": "Officer", "Meera Iyer": "Engineer", "Sanjay More": "Officer" };

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

type Sample = { type: PaRequestType; mode: "NEFT" | "CASH"; by: string; vendor?: number; payee?: string; amount: string; nature: string; ago: number; step: "AUTHORITY" | "RECEIVE" | "VERIFY" | "PAYMENT" | "PAID" | "SENT_BACK" };
const SAMPLES: Sample[] = [
  { type: "PAYMENT_ADVICE", mode: "NEFT", by: "Neha Kulkarni", vendor: 0, amount: "18500.00", nature: "Brochure printing for the trade fair", ago: 1, step: "AUTHORITY" },
  { type: "PAYMENT_ADVICE", mode: "NEFT", by: "Meera Iyer", vendor: 1, amount: "42000.00", nature: "Cutting tools for the CNC machines", ago: 4, step: "RECEIVE" },
  { type: "PAYMENT_ADVICE", mode: "NEFT", by: "Sanjay More", vendor: 1, amount: "9800.00", nature: "Measuring gauges", ago: 7, step: "PAYMENT" },
  { type: "PAYMENT_ADVICE", mode: "NEFT", by: "Neha Kulkarni", vendor: 2, amount: "26500.00", nature: "Lunch for the customer meet", ago: 15, step: "PAID" },
  { type: "CASH_VOUCHER", mode: "CASH", by: "Sanjay More", payee: "Local courier", amount: "1250.00", nature: "Courier charges", ago: 3, step: "SENT_BACK" },
  { type: "REIMBURSEMENT", mode: "NEFT", by: "Meera Iyer", payee: "Meera Iyer", amount: "3400.00", nature: "Travel to a customer site", ago: 2, step: "AUTHORITY" },
];

export async function loadPaymentDeskDemo(db: DB, log: (m: string) => void = () => {}, run?: DemoRun): Promise<{ orgId: string | null }> {
  const r = runFor(db, log, run);
  const from = { ...r.counts };
  const [{ orgName }] = (await db.execute<{ orgName: string }>(sql`select org_name as "orgName" from settings where id = 1`)).rows;
  let org = (await db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.code, "DEMO")))[0];
  await r.piece("pd:org", "Payment Desk organisation (code DEMO)", async () => !!org, async () => {
    org = await createOrganization(db, { name: orgName || "Demo Company", code: "DEMO", address: "Pune, Maharashtra", letterheadTitle: "Payment Advice" });
  });
  if (!r.willHave("pd:org")) return { orgId: null };
  if (!org) {
    // A dry run, and the organisation is not there yet: everything below would be added with it.
    for (const sample of SAMPLES) await r.piece(`pd:sample:${sample.nature}`, `sample request "${sample.nature}"`, async () => false, async () => {}, ["pd:org"]);
    log(r.summary("Payment Desk", from));
    return { orgId: null };
  }
  const orgId = org.id;

  // ERPOne shared lists: branches, designations and suppliers are the ERP's; the Payment Desk's lists follow them (lib/shared-lists/sync.ts).
  const haveBranches = new Set((await db.select({ n: erpBranches.name }).from(erpBranches)).map((x) => x.n));
  const haveTitles = new Set((await db.select({ n: erpDesignations.name }).from(erpDesignations)).map((x) => x.n));
  await r.piece("pd:lists", "branches and designations in the ERP lists", async () => BRANCHES.every((n) => haveBranches.has(n)) && DESIGNATIONS.every((n) => haveTitles.has(n)), async () => {
    await db.insert(erpBranches).values(BRANCHES.map((name, i) => ({ name, sortOrder: i + 1 }))).onConflictDoNothing();
    await db.insert(erpDesignations).values(DESIGNATIONS.map((name, i) => ({ name, sortOrder: i + 1 }))).onConflictDoNothing();
  });
  // The demo users' branch and designation: only on a database just emptied (a real person's own choice is never overwritten).
  if (r.fresh && !r.dryRun) {
    const [headOffice] = await db.select().from(erpBranches).where(eq(erpBranches.name, BRANCHES[0]));
    const titles = await db.select().from(erpDesignations);
    for (const u of await db.select({ id: appUsers.id, name: appUsers.fullName }).from(appUsers)) {
      const title = titles.find((t) => t.name === (DESIGNATION_OF[u.name] ?? "Executive"));
      await db.update(appUsers).set({ branchId: headOffice.id, designationId: title?.id ?? null }).where(eq(appUsers.id, u.id));
    }
  }
  const haveSuppliers = new Set((await db.select({ name: invSuppliers.name }).from(invSuppliers)).map((x) => x.name.toLowerCase()));
  const newSuppliers = VENDORS.filter((v) => !haveSuppliers.has(v.companyName.toLowerCase()));
  await r.piece("pd:suppliers", "the three demo suppliers", async () => !newSuppliers.length, async () => {
    await db.insert(invSuppliers).values(newSuppliers.map((v) => ({ name: v.companyName, contactName: v.contactPerson, phone: v.contactPhone, address: v.address, email: `accounts@${v.companyName.toLowerCase().replace(/[^a-z]+/g, "")}.example` })));
  });
  // The Payment Desk's lists follow the ERP's. Run it only when this run added something it carries over.
  const addedSuppliers = r.stateOf("pd:suppliers") === "added";
  if (!r.dryRun && (addedSuppliers || r.fresh || r.stateOf("pd:org") === "added")) await syncPaymentDeskLists(db);
  // MSME details stay the Payment Desk's own: set only on the vendors this run just brought in.
  if (addedSuppliers) {
    for (const v of newSuppliers) await db.update(pa.paVendors).set({ isMsme: v.isMsme }).where(sql`${pa.paVendors.orgId} = ${orgId} and lower(${pa.paVendors.companyName}) = lower(${v.companyName})`);
  } else if (r.fresh && !r.dryRun) {
    for (const v of VENDORS) await db.update(pa.paVendors).set({ isMsme: v.isMsme }).where(sql`${pa.paVendors.orgId} = ${orgId} and lower(${pa.paVendors.companyName}) = lower(${v.companyName})`);
  }

  const staff = await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.orgId, orgId));
  const depts = await db.select().from(pa.paDepartments).where(eq(pa.paDepartments.orgId, orgId));
  const staffOf = (name: string) => staff.find((x) => x.fullName === name);
  const deptOf = (name: string) => depts.find((d) => d.id === staffOf(name)?.departmentId)?.name ?? "All departments";
  let [authority] = await db.select().from(pa.paAuthorities).where(and(eq(pa.paAuthorities.orgId, orgId), eq(pa.paAuthorities.name, "Sunita Joshi")));
  const sunita = staffOf("Sunita Joshi");
  await r.piece("pd:authority", "Recommending authority Sunita Joshi, with her staff linked to her", async () => !!authority, async () => {
    if (!sunita) return void log("Payment Desk: Sunita Joshi is not on the staff list yet, so her authority was not added.");
    [authority] = await db.insert(pa.paAuthorities).values({ orgId, name: "Sunita Joshi", email: demoEmail("Sunita Joshi"), employeeId: sunita.id }).returning();
    await db.insert(pa.paEmployeeAuthorities).values(staff.filter((x) => x.fullName !== "Sunita Joshi").map((x) => ({ orgId, employeeId: x.id, authorityId: authority.id, sortOrder: 1 })));
  });
  const allVendors = await db.select().from(pa.paVendors).where(eq(pa.paVendors.orgId, orgId));
  const vendors = VENDORS.map((v) => allVendors.find((x) => x.companyName.toLowerCase() === v.companyName.toLowerCase()));

  // Every demo user who can sign in joins the organisation; a person who is already a member is left exactly as they are.
  const people = await db
    .select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email })
    .from(appUsers)
    .where(r.fresh ? eq(appUsers.canSignIn, true) : and(eq(appUsers.canSignIn, true), eq(appUsers.isDemo, true)));
  const members = await db.select().from(pa.paOrgMembers).where(eq(pa.paOrgMembers.orgId, orgId));
  const roles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, orgId));
  const roleId = (key: string) => roles.find((x) => x.key === key)?.id;
  const memberIds: Record<string, string> = {};
  for (const m of members) {
    const who = people.find((p) => p.id === m.appUserId);
    if (who) memberIds[who.name] = m.id;
  }
  for (const p of people) {
    const key = ORG_ROLE[p.name] ?? "EMPLOYEE";
    await r.piece(`pd:member:${p.name}`, `member ${p.name} (${key})`, async () => members.some((m) => m.appUserId === p.id), async () => {
      const rid = roleId(key);
      if (!rid || (key === "AUTHORITY" && !authority)) return void log(`Payment Desk: ${p.name} was not added (the ${key} role or authority is missing).`);
      memberIds[p.name] = await attachMember(db, orgId, p.id, {
        roleIds: [rid],
        authorityId: key === "AUTHORITY" ? authority.id : null,
        employeeId: staff.find((x) => x.appUserId === p.id)?.id ?? null,
      });
    }, key === "AUTHORITY" ? ["pd:authority"] : []);
  }

  // The standard workflow of each request type, as the plan a request carries.
  const workflows = await db.select().from(pa.paWorkflows).where(eq(pa.paWorkflows.orgId, orgId));
  const stages = workflows.length ? await db.select().from(pa.paWorkflowStages).where(inArray(pa.paWorkflowStages.workflowId, workflows.map((w) => w.id))).orderBy(asc(pa.paWorkflowStages.position)) : [];
  const planFor = (type: PaRequestType) => {
    const wf = workflows.find((w) => w.requestType === type)!;
    return { workflowId: wf.id, stagePlan: stages.filter((x) => x.workflowId === wf.id).map((x) => ({ id: x.id, position: x.position, kind: x.kind, name: x.name })) as pa.StagePlanItem[] };
  };

  // Each sample request is found by who asked and what it was for, so a second run adds none.
  const haveRequests = await db.select({ by: pa.paRequests.submittedByName, nature: pa.paRequests.natureOfExpenditure }).from(pa.paRequests).where(eq(pa.paRequests.orgId, orgId));
  for (const s of SAMPLES) {
    await r.piece(`pd:sample:${s.nature}`, `sample request "${s.nature}" (${s.by})`, async () => haveRequests.some((x) => x.by === s.by && x.nature === s.nature), async () => {
      if (!authority) return void log(`Payment Desk: "${s.nature}" was not added (no recommending authority).`);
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
          submittedByDepartment: deptOf(s.by),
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
    }, ["pd:org"]);
  }
  log(r.summary("Payment Desk", from));
  return { orgId };
}
