/**
 * Works out the "Next step" line (lib/next-step.ts) from the database: a lab form, a request for approval, a quotation, a PCS, a test report
 * and an enquiry. It only reads. Free of Next.js imports.
 */
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { REVISION_CHANGES, REVISION_OPEN } from "@/lib/quotes/revision-open";
import { levelName } from "@/lib/org/authority-levels";
import { ownerLevelsOf, peopleOfStep } from "@/lib/projects/board";
import { deciders } from "@/lib/flow/flow";
import { feasibilityAnswer } from "@/lib/lab/feasibility-reason";
import { allSaidNo, answerSummary } from "@/lib/purchase/enquiries";
import type { Directory } from "@/lib/org/approval-table";
import { approvalStep, deptMissing, deptRoleName, levelStep, NO_DEPARTMENT, roleStep, step, type DeptRole, type NextStep } from "@/lib/next-step";
import type { DB, Tx } from "./client";
import { vendorAnswersOf } from "./crm-outsource-writer";
import { flowStateOf } from "./flow-writer";
import { moduleIsOn } from "./module-switch";
import { loadDirectory } from "./org-writer";
import { orderedStepsOf, projectDepts } from "./project-writer";
import { purchaseDesk } from "./purchase-notices";
import { approvedPcsOfLead } from "./quote-pcs-read";
import { appUsers, crmStages, departments, flowRequests, flowSteps, labFeasibility, labJobCards, labReports, labSheets, leadDepartments, leads, projects, quotations, quoteRevisions } from "./schema";
import { purPcs, purRequests } from "./schema-purchase";

interface People {
  dir: Directory;
  names(ids: readonly string[]): Promise<string[]>;
  dept(code: string | null): Promise<string>;
}

async function people(db: DB | Tx): Promise<People> {
  const dir = await loadDirectory(db);
  return {
    dir,
    async names(ids) {
      const rows = ids.length ? await db.select({ n: appUsers.fullName }).from(appUsers).where(inArray(appUsers.id, [...ids])).orderBy(asc(appUsers.fullName)) : [];
      return rows.map((r) => r.n);
    },
    async dept(code) {
      const [d] = code ? await db.select({ n: departments.name }).from(departments).where(eq(departments.code, code)) : [];
      return d?.n ?? "the department";
    },
  };
}

async function deptStep(p: People, code: string | null, role: DeptRole, does: string, link: NextStep["link"] = null, not: string | null = null): Promise<NextStep> {
  if (!code) return { text: `${role === "HEAD" ? "HOD" : "Assistant Manager"} ${does}`, missing: NO_DEPARTMENT, link };
  const dept = await p.dept(code);
  const set = (role === "HEAD" ? p.dir.heads : p.dir.assistants).get(code) ?? [];
  const ids = set.filter((id) => id !== not);
  // The HOD may check a form too, so a department without an Assistant Manager is not stuck.
  const instead = role === "ASSISTANT" && !ids.length ? await p.names((p.dir.heads.get(code) ?? []).filter((id) => id !== not)) : [];
  return roleStep(deptRoleName(role, dept), does, await p.names(ids), deptMissing(role, dept, set.length > 0, instead.join(", ")), link);
}

/** The people of a level. Execution works in its own department, so only that department's people are named. */
function ofDept(p: People, level: number, code: string | null): string[] {
  const all = [...(p.dir.levelHolders.get(level) ?? [])];
  const here = level === 6 && code ? new Set(p.dir.members.get(code) ?? []) : null;
  return here ? all.filter((id) => here.has(id)) : all;
}

const team = async (p: People, level: number, does: string, link: NextStep["link"] = null) => levelStep(level, does, await p.names(p.dir.levelHolders.get(level) ?? []), link);

/** A waiting request: who gives the approval now. Null when it is not waiting. */
async function requestStep(db: DB | Tx, p: People, r: typeof flowRequests.$inferSelect | undefined): Promise<NextStep | null> {
  if (!r || r.status !== "WAITING") return null;
  const steps = await db.select().from(flowSteps).where(eq(flowSteps.requestId, r.id)).orderBy(asc(flowSteps.id));
  const s = flowStateOf(r);
  return approvalStep({ stage: r.stage, tokens: r.stage === "FIRST" ? r.firstTokens : r.finalTokens, dept: await p.dept(r.deptCode), deptCode: r.deptCode, names: await p.names(deciders(s, steps, p.dir)) }, p.dir);
}

async function requestById(db: DB | Tx, p: People, id: string | null) {
  const [r] = id ? await db.select().from(flowRequests).where(eq(flowRequests.id, id)) : [];
  return requestStep(db, p, r);
}

/** The oldest request waiting on one thing (a project, an invoice, a sales order...). */
export async function nextOfRequest(db: DB | Tx, kinds: readonly string[], subjectId: string): Promise<NextStep | null> {
  const [r] = await db
    .select()
    .from(flowRequests)
    .where(and(inArray(flowRequests.subjectKind, [...kinds]), eq(flowRequests.subjectId, subjectId), eq(flowRequests.status, "WAITING")))
    .orderBy(asc(flowRequests.requestedAt))
    .limit(1);
  return r ? requestStep(db, await people(db), r) : null;
}

// ---- Lab forms -------------------------------------------------------------------------------------------------------------------

async function formStep(p: People, what: string, f: { status: string; deptCode: string | null; preparer: string | null }, link: NextStep["link"] = null): Promise<NextStep | null> {
  if (f.status === "DRAFT") return deptStep(p, f.deptCode, "ASSISTANT", `checks this ${what}`, link, f.preparer);
  if (f.status === "CHECKED") return deptStep(p, f.deptCode, "HEAD", `approves this ${what}`, link);
  return null;
}

async function feasibilityStep(db: DB | Tx, p: People, f: typeof labFeasibility.$inferSelect, link: NextStep["link"] = null): Promise<NextStep> {
  if (f.status === "DRAFT" && !f.decision) return deptStep(p, f.deptCode, "HEAD", "fills in this form and chooses the feasibility decision", link);
  // A form can be checked before the decision is chosen, but it can't be approved without one.
  if (f.status === "CHECKED" && !f.decision) return deptStep(p, f.deptCode, "HEAD", "chooses the feasibility decision, because this form can't be approved without one", link);
  const waiting = await formStep(p, "form", { status: f.status, deptCode: f.deptCode, preparer: f.preparedBy }, link);
  if (waiting) return waiting;
  const answer = feasibilityAnswer(f.decision);
  if (answer === "NO") return step("Nothing more. The enquiry is Lost (Not feasible)");
  if (answer === "VENDOR") return vendorStep(db, p, f.leadId);
  return team(p, 2, "makes the quotation", { href: `/crm/enquiries/${f.leadId}`, label: "Enquiry" });
}

/** Work with a vendor, up to the quotation: ask, wait for the answers, compare the prices (PCS), quote. */
async function vendorStep(db: DB | Tx, p: People, leadId: string): Promise<NextStep> {
  const link = { href: `/purchase/enquiries/${leadId}`, label: "Vendor enquiry" };
  const purchase = async (does: string, at = link) => roleStep("Purchase", does, await p.names(await purchaseDesk(db)), { text: "Nobody can make purchase orders yet. Give the Purchase role to someone", href: "/settings/users", where: "Settings > Users" }, at);
  if (!(await moduleIsOn(db, "purchase"))) return purchase("asks the vendors");
  if ((await approvedPcsOfLead(db, leadId)).length) return team(p, 2, "makes the quotation with the approved vendor price", { href: `/crm/enquiries/${leadId}`, label: "Enquiry" });
  const [pcs] = await db.select({ c: purPcs }).from(purPcs).innerJoin(purRequests, eq(purRequests.id, purPcs.requestId)).where(eq(purRequests.leadId, leadId)).orderBy(desc(purPcs.createdAt)).limit(1);
  const pcsLink = pcs ? { href: `/purchase/quotations/${pcs.c.requestId}`, label: "PCS" } : link;
  if (pcs?.c.status === "ASKED") {
    const s = await requestById(db, p, pcs.c.flowRequestId);
    if (s) return { ...s, text: `${s.text} of the price comparison (PCS)`, link: pcsLink };
  }
  if (pcs) return purchase("finishes the price comparison (PCS) and asks for its approval", pcsLink);
  const answers = await vendorAnswersOf(db, leadId);
  if (!answers.length) return purchase("asks the vendors");
  if (answerSummary(answers).canDo) return purchase("compares the vendors' prices (PCS) and asks for its approval");
  if (allSaidNo(answers)) {
    const [f] = await db.select({ d: labFeasibility.deptCode }).from(labFeasibility).where(eq(labFeasibility.leadId, leadId));
    return deptStep(p, f?.d ?? null, "HEAD", "decides, because every vendor said no: mark the enquiry Lost, or change the feasibility form", { href: `/crm/enquiries/${leadId}`, label: "Enquiry" });
  }
  return answers.some((a) => a.status === "TO_SEND") ? purchase("sends the enquiry to the vendors") : purchase("records the vendors' answers when they come");
}

export async function nextOfFeasibility(db: DB | Tx, id: string): Promise<NextStep | null> {
  const [f] = await db.select().from(labFeasibility).where(eq(labFeasibility.id, id));
  if (!f) return null;
  const p = await people(db);
  // Once the enquiry has moved on (a quotation, a project, won or lost), the enquiry's own next step is the right one.
  const own = await feasibilityStep(db, p, f);
  return f.status === "APPROVED" && feasibilityAnswer(f.decision) !== "NO" ? ((await leadStep(db, p, f.leadId)) ?? own) : own;
}

export async function nextOfJobCard(db: DB | Tx, id: string): Promise<NextStep | null> {
  const [c] = await db.select({ status: labJobCards.status, preparer: labJobCards.preparedBy, deptCode: projects.deptCode }).from(labJobCards).innerJoin(projects, eq(projects.id, labJobCards.projectId)).where(eq(labJobCards.id, id));
  return c ? formStep(await people(db), "job card", c) : null;
}

export async function nextOfSheet(db: DB | Tx, id: string): Promise<NextStep | null> {
  const [c] = await db
    .select({ status: labSheets.status, preparer: labSheets.testedBy, deptCode: projects.deptCode })
    .from(labSheets)
    .innerJoin(labJobCards, eq(labJobCards.id, labSheets.cardId))
    .innerJoin(projects, eq(projects.id, labJobCards.projectId))
    .where(eq(labSheets.id, id));
  return c ? formStep(await people(db), "data sheet", c) : null;
}

export async function nextOfReport(db: DB | Tx, id: string): Promise<NextStep | null> {
  const [r] = await db
    .select({ status: labReports.status, deptCode: projects.deptCode })
    .from(labReports)
    .innerJoin(labJobCards, eq(labJobCards.id, labReports.cardId))
    .innerJoin(projects, eq(projects.id, labJobCards.projectId))
    .where(eq(labReports.id, id));
  if (!r) return null;
  const waiting = await nextOfRequest(db, ["lab_report"], id);
  if (waiting) return waiting;
  const p = await people(db);
  const execution = async (does: string) => levelStep(6, does, await p.names(ofDept(p, 6, r.deptCode)));
  if (r.status === "DRAFT") return execution("finishes the report and sends it for review");
  if (r.status === "AMENDING") return execution("makes the approved change and sends the report for review again");
  if (r.status === "AUTHORISED") return step("The report is issued to the customer");
  return null;
}

// ---- PCS ----------------------------------------------------------------------------------------------------------------------------

/** `requestId`: the purchase request the PCS belongs to (the address of the PCS page). */
export async function nextOfPcs(db: DB | Tx, requestId: string): Promise<NextStep | null> {
  const [c] = await db.select().from(purPcs).where(eq(purPcs.requestId, requestId));
  if (!c) return null;
  const p = await people(db);
  const waiting = c.status === "ASKED" ? await requestById(db, p, c.flowRequestId) : null;
  if (waiting) return waiting;
  const desk = await p.names(await purchaseDesk(db));
  const none = { text: "Nobody can make purchase orders yet. Give the Purchase role to someone", href: "/settings/users", where: "Settings > Users" };
  if (c.status === "APPROVED") {
    const [r] = await db.select({ leadId: purRequests.leadId, status: purRequests.status }).from(purRequests).where(eq(purRequests.id, requestId));
    if (r?.status === "CONVERTED") return null;
    if (r?.leadId) {
      const [q] = await db.select({ id: quotations.id, status: quotations.status }).from(quotations).where(and(eq(quotations.leadId, r.leadId), isNull(quotations.deletedAt), isNull(quotations.cancelledAt))).orderBy(desc(quotations.createdAt)).limit(1);
      if (!q) return team(p, 2, "makes the quotation with this price", { href: `/crm/enquiries/${r.leadId}`, label: "Enquiry" });
      if (q.status !== "ACCEPTED") return step("The customer accepts the quotation. Then Purchase makes the vendor's order", { href: `/quotations/${q.id}`, label: "Quotation" });
    }
    return roleStep("Purchase", "makes the vendor's order", desk, none);
  }
  return roleStep("Purchase", c.status === "REJECTED" ? "changes the PCS and asks for approval again" : "finishes the PCS and asks for its approval", desk, none);
}

// ---- Quotations and enquiries ------------------------------------------------------------------------------------------------------

async function quotationStep(db: DB | Tx, p: People, q: typeof quotations.$inferSelect, link: NextStep["link"] = null): Promise<NextStep | null> {
  if (q.cancelledAt || q.deletedAt) return null;
  const [rev] = await db
    .select()
    .from(quoteRevisions)
    .where(and(eq(quoteRevisions.quotationId, q.id), inArray(quoteRevisions.status, [...REVISION_OPEN]), inArray(quoteRevisions.kind, [...REVISION_CHANGES])))
    .orderBy(desc(quoteRevisions.createdAt))
    .limit(1);
  const dept = rev?.snapshot.deptCode ?? q.deptCode;
  const ask = (what: string) => deptStep(p, dept, "HEAD", `asks for the approval of ${what}`, link);
  if (rev?.status === "TO_ASK") return ask(`revision ${rev.label}`);
  const waiting = await requestById(db, p, rev ? rev.requestId : q.approvalState === "WAITING" ? q.approvalRequestId : null);
  if (waiting) return { ...waiting, text: `${waiting.text}${rev ? ` of revision ${rev.label}` : ""}`, link };
  if (q.status === "DRAFT" && q.approvalState === "TO_ASK") return ask("the special rate or discount");
  if (q.status === "DRAFT" && q.approvalState === "REJECTED") return team(p, 2, "changes the rates, because the approval was not given", link);
  if (q.status === "DRAFT") return team(p, 2, "sends the quotation to the customer", link);
  if (q.status === "SENT") return step("The customer answers. The Quotation team follows up and records the answer", link);
  if (q.status === "REJECTED") return team(p, 2, "makes a new quotation, or the enquiry is marked Lost, because the customer said no", link);
  return null;
}

async function projectStep(db: DB | Tx, p: People, leadId: string): Promise<NextStep | null> {
  const [project] = await db.select().from(projects).where(eq(projects.leadId, leadId));
  if (!project) return null;
  const link = { href: `/projects/${project.id}`, label: `Project ${project.ref}` };
  if (project.status === "CANCELLED") return step("Nothing more. The project was cancelled", link);
  if (project.status === "ON_HOLD") return step("The project is on hold until someone resumes it", link);
  const now = (await orderedStepsOf(db, project)).find((s) => s.status !== "DONE");
  if (!now) return step("Nothing more. All steps of the project are done", link);
  const does = `does the project step “${now.name}”`;
  const levels = ownerLevelsOf(now);
  if (!levels.length && !now.ownerUserId) return step(`The project is at ${now.name}`, link);
  // A step of the HOD or the Assistant Manager alone is for the ones set for the project's department.
  if (!now.ownerUserId && levels.length === 1 && (levels[0] === 4 || levels[0] === 5)) return deptStep(p, project.deptCode, levels[0] === 4 ? "HEAD" : "ASSISTANT", does, link);
  const here = new Set((await projectDepts(db, project)).flatMap((d) => [...(p.dir.members.get(d) ?? []), ...(p.dir.heads.get(d) ?? []), ...(p.dir.assistants.get(d) ?? [])]));
  const names = await p.names(peopleOfStep(now, p.dir.levelHolders, here));
  return levels.length ? levelStep(levels[0], does, names, link, levels.map(levelName).join(" or ")) : roleStep("The step's owner", does, names, null, link);
}

/** After the customer said yes: the PO, then the project. */
async function acceptedStep(p: People, lead: { id: string; confirmedAt: Date | null }): Promise<NextStep> {
  return lead.confirmedAt ? team(p, 1, "opens the project") : team(p, 1, "records the customer's PO");
}

export async function nextOfQuotation(db: DB | Tx, id: string): Promise<NextStep | null> {
  const [q] = await db.select().from(quotations).where(eq(quotations.id, id));
  if (!q) return null;
  const p = await people(db);
  const own = await quotationStep(db, p, q);
  if (own || q.cancelledAt || q.status !== "ACCEPTED") return own;
  if (!q.leadId) return team(p, 3, "makes the sales order");
  const [lead] = await db.select().from(leads).where(eq(leads.id, q.leadId));
  return (await projectStep(db, p, q.leadId)) ?? (lead ? acceptedStep(p, lead) : null);
}

async function leadStep(db: DB | Tx, p: People, leadId: string): Promise<NextStep | null> {
  const [row] = await db.select({ l: leads, key: crmStages.key, type: crmStages.type }).from(leads).innerJoin(crmStages, eq(crmStages.id, leads.stageId)).where(and(eq(leads.id, leadId), isNull(leads.deletedAt)));
  if (!row) return null;
  if (row.type === "LOST") return step("Nothing more. The enquiry is Lost");
  const project = (await moduleIsOn(db, "projects")) ? await projectStep(db, p, leadId) : null;
  if (project) return project;
  if (row.type === "WON") return null;
  const quotes = await db.select().from(quotations).where(and(eq(quotations.leadId, leadId), isNull(quotations.deletedAt), isNull(quotations.cancelledAt))).orderBy(desc(quotations.createdAt));
  const q = quotes.find((x) => x.status === "ACCEPTED") ?? quotes[0];
  if (q) return (await quotationStep(db, p, q, { href: `/quotations/${q.id}`, label: `Quotation ${q.quoteNo}` })) ?? (q.status === "ACCEPTED" ? acceptedStep(p, row.l) : null);
  if (await moduleIsOn(db, "lab")) {
    const [f] = await db.select().from(labFeasibility).where(eq(labFeasibility.leadId, leadId));
    if (f) return feasibilityStep(db, p, f, f.status === "APPROVED" ? null : { href: `/lab/feasibility/${f.id}`, label: "Feasibility form" });
    if (row.key === "enquiry_generation") return team(p, 1, "contacts the customer and moves the enquiry to Contacted");
    const [d] = await db.select({ c: leadDepartments.deptCode }).from(leadDepartments).where(eq(leadDepartments.leadId, leadId)).orderBy(asc(leadDepartments.deptCode)).limit(1);
    return deptStep(p, d?.c ?? null, "HEAD", "fills in the feasibility form");
  }
  if (row.key === "enquiry_generation") return team(p, 1, "contacts the customer and moves the enquiry to Contacted");
  return team(p, 2, "makes the quotation");
}

export const nextOfLead = async (db: DB | Tx, leadId: string): Promise<NextStep | null> => leadStep(db, await people(db), leadId);
