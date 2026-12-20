/**
 * Approvals' starting lists (the original App Hub's seed scripts: 20 expense types and 26 HR request types), and its Departments and
 * Branches brought in line with the ERP's (Settings > Lists). Safe to run more than once (see scripts/demo-kit.ts): a name already there is
 * left as it is, and the lists are brought in line with the ERP's only on a database just emptied (`fresh`), because that step also updates rows.
 * Used by db:reset and db:seed (demo), the demo:load top-up, and the Approvals database test.
 */
import { sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { appUsers } from "../db/schema";
import * as apr from "../db/schema-approvals";
import { aprCategories, aprHrCategories } from "../db/schema-approvals";
import { financialYearOf } from "../lib/approvals/format";
import { syncApprovalsLists } from "../lib/shared-lists/approvals-sync";
import { DemoRun, runFor } from "./demo-kit";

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

export async function loadApprovalsLists(db: DB, log: (m: string) => void = () => {}, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  const haveExpense = new Set((await db.select({ n: aprCategories.name }).from(aprCategories)).map((x) => x.n));
  const haveHr = new Set((await db.select({ n: aprHrCategories.name }).from(aprHrCategories)).map((x) => x.n));
  const missingExpense = EXPENSE_TYPES.filter((n) => !haveExpense.has(n));
  const missingHr = HR_REQUEST_TYPES.filter((n) => !haveHr.has(n));
  await kit.piece("apr:expense-types", `${EXPENSE_TYPES.length} expense types${missingExpense.length ? ` (${missingExpense.length} missing)` : ""}`, async () => !missingExpense.length, async () => {
    await db.insert(aprCategories).values(EXPENSE_TYPES.map((name, i) => ({ name, sort: (i + 1) * 10 }))).onConflictDoNothing();
  });
  await kit.piece("apr:hr-types", `${HR_REQUEST_TYPES.length} HR request types${missingHr.length ? ` (${missingHr.length} missing)` : ""}`, async () => !missingHr.length, async () => {
    await db.insert(aprHrCategories).values(HR_REQUEST_TYPES.map((name, i) => ({ name, sort: (i + 1) * 10 }))).onConflictDoNothing();
  });
  // Bringing the Departments and Branches in line with the ERP's lists also updates and switches off rows, so only a database just emptied does it.
  if (kit.fresh && !kit.dryRun) await syncApprovalsLists(db);
  log(kit.summary("Approvals lists", from));
}

/* ------------------------------------------------------------------ demo requests */

type DemoStep = { label: string; who: string; status: "pending" | "approved" | "rejected" | "waiting"; comment?: string };
type DemoRequest = {
  type: "hr" | "expenditure_small" | "expenditure_large" | "budget";
  requester: string;
  daysAgo: number;
  amountRupees: number | null;
  steps: DemoStep[];
  hr?: { firstName: string; lastName: string; category: string; description: string };
  spend?: { category: string; nature: string; vendor: string };
  budget?: { eventName: string; description: string; department: string; income: [string, number][]; expenses: [string, number][]; vendors: [string, number][] };
};

/**
 * Six sample requests across HR, spending and budget, at different steps, following the default approval levels of the demo roles:
 * Sunita Joshi (Manager: HR and Spending approver) at level 1, Demo Admin (Final approver) at level 2; budgets go to the approver picked.
 */
const DEMO_REQUESTS: DemoRequest[] = [
  {
    type: "hr", requester: "Neha Kulkarni", daysAgo: 1, amountRupees: 12_000,
    steps: [{ label: "HR approver", who: "Sunita Joshi", status: "pending" }, { label: "Final approver", who: "Demo Admin", status: "waiting" }],
    hr: { firstName: "Neha", lastName: "Kulkarni", category: "Training & Development Expenses", description: "Two-day CAD refresher course for the sales team." },
  },
  {
    type: "hr", requester: "Vikram Shah", daysAgo: 4, amountRupees: 8_500,
    steps: [{ label: "HR approver", who: "Sunita Joshi", status: "approved", comment: "Recommended." }, { label: "Final approver", who: "Demo Admin", status: "pending" }],
    hr: { firstName: "Vikram", lastName: "Shah", category: "Employee Onboarding Expenses", description: "Laptop bag, ID card and induction kit for the new accounts assistant." },
  },
  {
    type: "expenditure_large", requester: "Rohan Deshpande", daysAgo: 9, amountRupees: 48_000,
    steps: [{ label: "Spending approver", who: "Sunita Joshi", status: "approved" }, { label: "Final approver", who: "Demo Admin", status: "approved", comment: "Approved. Please share the invoice when the work is done." }],
    spend: { category: "Equipment Repair", nature: "Annual service of the salt spray chamber's compressor.", vendor: "Precision Calibration Services" },
  },
  {
    type: "expenditure_small", requester: "Neha Kulkarni", daysAgo: 6, amountRupees: 7_200,
    steps: [{ label: "Spending approver", who: "Sunita Joshi", status: "rejected", comment: "Please use the stationery already in stock this month." }],
    spend: { category: "Printing & Stationery", nature: "Visiting cards and brochures for the trade fair.", vendor: "Pune Print House" },
  },
  {
    type: "budget", requester: "Vikram Shah", daysAgo: 2, amountRupees: 2_40_000,
    steps: [{ label: "Budget Approver", who: "Demo Admin", status: "pending" }],
    budget: {
      eventName: "EV Battery Safety Workshop", description: "One-day workshop for member companies on battery abuse testing.", department: "Battery & Cell Testing",
      income: [["Participant fees", 1_80_000], ["Sponsorship", 1_00_000]], expenses: [["Venue and catering", 1_20_000], ["Speaker honorarium", 60_000], ["Printing and kits", 60_000]],
      vendors: [["Hotel Sunshine", 1_20_000]],
    },
  },
  {
    type: "budget", requester: "Sunita Joshi", daysAgo: 20, amountRupees: 95_000,
    steps: [{ label: "Budget Approver", who: "Demo Admin", status: "approved", comment: "Approved." }],
    budget: {
      eventName: "Members' Quality Day", description: "Half-day meet on lab accreditation for member companies.", department: "Rapid Prototyping",
      income: [["Participant fees", 60_000]], expenses: [["Hall and tea", 45_000], ["Certificates and kits", 50_000]],
      vendors: [["Pune Print House", 50_000]],
    },
  },
];

const PREFIX = { hr: "HR", expenditure_large: "EXP", expenditure_small: "EXB" } as const;

/** The next number of a key ("EXP-2026-27"): the same one atomic statement the real writer uses, so it only ever goes up. */
async function nextNumber(db: DB, key: string): Promise<number> {
  const [row] = await db
    .insert(apr.aprCounters)
    .values({ key, lastValue: 1 })
    .onConflictDoUpdate({ target: apr.aprCounters.key, set: { lastValue: sql`${apr.aprCounters.lastValue} + 1` } })
    .returning({ n: apr.aprCounters.lastValue });
  return row?.n ?? 1;
}

/** What a sample request is about (its identity when looking for it again): the type, who asked, and the one line that names it. */
const aboutOf = (r: DemoRequest) => `${r.type}|${r.requester}|${r.hr?.description ?? r.spend?.nature ?? r.budget?.eventName ?? ""}`;

/**
 * Adds the six sample requests that are not there yet (each found by its type, who asked and what it is about), numbered from the
 * running counters, which only ever go up. Needs the demo users and the Approvals lists.
 */
export async function loadApprovalsDemo(db: DB, log: (m: string) => void = () => {}, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  const people = await db.select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email }).from(appUsers);
  const who = (name: string) => {
    const p = people.find((x) => x.name === name);
    if (!p) throw new Error(`Demo user ${name} is missing.`);
    return { id: p.id, name: p.name, email: p.email ?? "" };
  };
  const haveAbout = new Set<string>([
    ...(await db.select({ t: apr.aprRequests.type, by: apr.aprRequests.requesterName, d: apr.aprHrDetails.description }).from(apr.aprRequests).innerJoin(apr.aprHrDetails, sql`${apr.aprHrDetails.requestId} = ${apr.aprRequests.id}`)).map((x) => `${x.t}|${x.by}|${x.d ?? ""}`),
    ...(await db.select({ t: apr.aprRequests.type, by: apr.aprRequests.requesterName, d: apr.aprExpenditureDetails.natureOfExpenditure }).from(apr.aprRequests).innerJoin(apr.aprExpenditureDetails, sql`${apr.aprExpenditureDetails.requestId} = ${apr.aprRequests.id}`)).map((x) => `${x.t}|${x.by}|${x.d ?? ""}`),
    ...(await db.select({ t: apr.aprRequests.type, by: apr.aprRequests.requesterName, d: sql<string>`${apr.aprRequests.budgetDetails} ->> 'eventName'` }).from(apr.aprRequests).where(sql`${apr.aprRequests.type} = 'budget'`)).map((x) => `${x.t}|${x.by}|${x.d ?? ""}`),
  ]);
  const hrCats = await db.select().from(apr.aprHrCategories);
  const cats = await db.select().from(apr.aprCategories);
  const depts = await db.select().from(apr.aprDepartments);
  const now = Date.now();
  const at = (daysAgo: number, hours = 0) => new Date(now - daysAgo * 86_400_000 + hours * 3_600_000);
  const fy = financialYearOf(new Date(now));

  // Oldest first, so the numbers follow the dates.
  for (const r of [...DEMO_REQUESTS].sort((a, b) => b.daysAgo - a.daysAgo)) {
    const label = `${r.type} request by ${r.requester}: ${r.hr?.description ?? r.spend?.nature ?? r.budget?.eventName ?? ""}`;
    const gone = [r.requester, ...r.steps.map((x) => x.who)].find((n) => !people.some((p) => p.name === n));
    if (gone) {
      kit.skip(`apr:request:${aboutOf(r)}`, label, `needs the demo user ${gone}`);
      continue;
    }
    await kit.piece(`apr:request:${aboutOf(r)}`, label, async () => haveAbout.has(aboutOf(r)), async () => {
    const requester = who(r.requester);
    const submitted = at(r.daysAgo);
    const decidedSteps = r.steps.filter((s) => s.status === "approved" || s.status === "rejected");
    const rejected = r.steps.find((s) => s.status === "rejected");
    const pendingIdx = r.steps.findIndex((s) => s.status === "pending");
    const status = rejected ? "rejected" : pendingIdx >= 0 ? "pending" : "approved";
    const lastDecision = decidedSteps.length ? at(r.daysAgo, 4 + decidedSteps.length * 20) : null;
    let requestNo: string | null = null;
    if (r.type === "budget") {
      if (status === "approved") requestNo = `BUD-${fy.slice(2, 4)}${fy.slice(5, 7)}-${String(await nextNumber(db, `BUD-${fy}`)).padStart(4, "0")}`;
    } else {
      const prefix = PREFIX[r.type];
      requestNo = `${prefix}-${fy}-${String(await nextNumber(db, `${prefix}-${fy}`)).padStart(4, "0")}`;
    }
    const current = pendingIdx >= 0 ? pendingIdx + 1 : rejected ? r.steps.indexOf(rejected) + 1 : r.steps.length;
    const budgetDetails = r.budget
      ? (() => {
          const d = depts.find((x) => x.name === r.budget!.department) ?? depts[0];
          return {
            eventName: r.budget.eventName, description: r.budget.description, departmentId: d.id, departmentName: d.name, financialYear: fy,
            incomeLines: r.budget.income.map(([name, rupees]) => ({ name, amountPaise: rupees * 100 })),
            expenseLines: r.budget.expenses.map(([name, rupees]) => ({ name, amountPaise: rupees * 100 })),
            vendors: r.budget.vendors.map(([name]) => name),
            vendorLines: r.budget.vendors.map(([name, rupees]) => ({ name, amountPaise: rupees * 100 })),
          };
        })()
      : null;

    const [req] = await db
      .insert(apr.aprRequests)
      .values({
        requestNo, type: r.type, status, requesterUserId: requester.id, requesterName: requester.name, requesterEmail: requester.email,
        requestedAt: submitted, financialYear: fy, currentStep: current, totalSteps: r.steps.length,
        currentApproverUserId: pendingIdx >= 0 ? who(r.steps[pendingIdx].who).id : null,
        decidedAt: status === "pending" ? null : lastDecision, decisionComment: status === "pending" ? null : (rejected?.comment ?? r.steps.at(-1)?.comment ?? null),
        amountPaise: r.amountRupees == null ? null : r.amountRupees * 100, budgetDetails, createdAt: submitted, updatedAt: lastDecision ?? submitted,
      })
      .returning({ id: apr.aprRequests.id });

    if (r.hr) {
      const cat = hrCats.find((c) => c.name === r.hr!.category) ?? hrCats[0];
      await db.insert(apr.aprHrDetails).values({ requestId: req.id, firstName: r.hr.firstName, lastName: r.hr.lastName, hrCategoryId: cat.id, description: r.hr.description });
    }
    if (r.spend) {
      const cat = cats.find((c) => c.name === r.spend!.category) ?? cats[0];
      await db.insert(apr.aprExpenditureDetails).values({ requestId: req.id, categoryId: cat.id, natureOfExpenditure: r.spend.nature, vendorName: r.spend.vendor, expenseDate: submitted.toISOString().slice(0, 10) });
    }

    const events: (typeof apr.aprApprovalEvents.$inferInsert)[] = [
      { requestId: req.id, action: "submitted", actorUserId: requester.id, actorName: requester.name, fromStatus: null, toStatus: "pending", createdAt: submitted },
    ];
    for (const [i, s] of r.steps.entries()) {
      const approver = who(s.who);
      const reached = i === 0 || r.steps[i - 1].status === "approved";
      const assignedAt = reached ? at(r.daysAgo, i * 20) : null;
      const decidedAt = s.status === "approved" || s.status === "rejected" ? at(r.daysAgo, 4 + (i + 1) * 20) : null;
      await db.insert(apr.aprRequestSteps).values({ requestId: req.id, stepNo: i + 1, stepLabel: s.label, approverUserId: approver.id, approverName: approver.name, status: s.status, comment: s.comment ?? null, assignedAt, decidedAt });
      if (assignedAt) events.push({ requestId: req.id, action: "assigned", stepNo: i + 1, actorUserId: requester.id, actorName: requester.name, fromStatus: "pending", toStatus: "pending", comment: `Sent to ${approver.name} (${s.label})`, createdAt: assignedAt });
      if (decidedAt) {
        const last = i === r.steps.length - 1 || s.status === "rejected";
        events.push({
          requestId: req.id, action: s.status === "rejected" ? "rejected" : "approved", stepNo: i + 1, actorUserId: approver.id, actorName: approver.name,
          fromStatus: "pending", toStatus: s.status === "rejected" ? "rejected" : last ? "approved" : "pending", comment: s.comment ?? null, createdAt: decidedAt,
        });
      }
      if (s.status === "pending") {
        await db.insert(apr.aprNotifications).values({ userId: approver.id, requestId: req.id, title: `${requestNo ?? r.budget?.eventName ?? "A request"} is waiting for your approval`, body: requester.name, link: `/approvals/requests/${req.id}`, createdAt: assignedAt ?? submitted });
      }
    }
    await db.insert(apr.aprApprovalEvents).values(events);
    });
  }
  log(kit.summary("Approvals sample requests", from));
}
