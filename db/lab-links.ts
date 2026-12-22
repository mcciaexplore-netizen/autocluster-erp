/**
 * What Lab work reads from the other modules, so nothing is typed twice: the customer and contact of an enquiry (CRM), the quotation
 * (Quotations), the confirmation (Projects), material in and out, the day a test started and ended (Projects plans), the customer's
 * TRF answer about witnessing. Everything is read when the screen is shown, so it is always the latest; nothing is copied except where a
 * document must keep what it said (an issued report keeps its inward and outward dates).
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { noLinks, type LinkedDates } from "@/lib/lab/jobcard";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { crmCompanies, crmContacts, crmStages, inwardEntries, labFeasibility, labJobCards, labReports, leadEvents, leads, projectDeliveries, projectPlans, quotations, trfForms, type Project } from "./schema";

export interface LeadParty {
  leadId: string;
  leadNo: string;
  customerName: string;
  address: string;
  contactPerson: string;
  contactNumber: string;
  email: string;
  deptCodes: string[];
}

/** The customer details of an enquiry, as the feasibility form and the report start from. */
export async function leadParty(db: DB | Tx, leadId: string): Promise<LeadParty | null> {
  const [l] = await db.select().from(leads).where(and(eq(leads.id, leadId), isNull(leads.deletedAt)));
  if (!l) return null;
  const [company] = l.companyId ? await db.select().from(crmCompanies).where(eq(crmCompanies.id, l.companyId)) : [];
  const [contact] = l.contactId ? await db.select().from(crmContacts).where(eq(crmContacts.id, l.contactId)) : [];
  const address = company
    ? [company.addressLine1, company.addressLine2, [company.city, company.pincode].filter(Boolean).join(" ")].map((x) => x?.trim()).filter(Boolean).join(", ")
    : l.city ?? "";
  const depts = await db.query.leadDepartments.findMany({ where: (t, { eq: e }) => e(t.leadId, leadId) });
  return {
    leadId,
    leadNo: l.leadNo,
    customerName: company?.name ?? l.companyName,
    address,
    contactPerson: contact?.name ?? l.contactName,
    contactNumber: l.phone ?? "",
    email: l.email ?? "",
    deptCodes: depts.map((d) => d.deptCode).sort(),
  };
}

const day = (d: Date | null | undefined) => (d ? todayInIndia(d) : null);

/** The quotation number of a lead's latest live quotation (empty while there is none). */
export async function quotationNoOf(db: DB | Tx, leadId: string, quotationId?: string | null): Promise<string> {
  if (quotationId) {
    const [q] = await db.select({ n: quotations.quoteNo, r: quotations.revLabel }).from(quotations).where(eq(quotations.id, quotationId));
    if (q) return q.r ? `${q.n} ${q.r}` : q.n;
  }
  const [q] = await db.select({ n: quotations.quoteNo, r: quotations.revLabel }).from(quotations).where(and(eq(quotations.leadId, leadId), isNull(quotations.deletedAt), ne(quotations.status, "REJECTED"))).orderBy(desc(quotations.createdAt)).limit(1);
  return q ? (q.r ? `${q.n} ${q.r}` : q.n) : "";
}

/** The inward numbers of a project (material in), the ones not cancelled. */
export async function inwardOf(db: DB | Tx, projectId: string): Promise<{ numbers: string; firstOn: string | null }> {
  const rows = await db.select().from(inwardEntries).where(and(eq(inwardEntries.projectId, projectId), isNull(inwardEntries.cancelledAt))).orderBy(asc(inwardEntries.receivedOn), asc(inwardEntries.number));
  return { numbers: rows.map((r) => r.number).join(", "), firstOn: rows[0]?.receivedOn ?? null };
}

/**
 * The customer's PO date: the day the enquiry reached the "Receipt of PO" stage in the CRM (the last time, if it went there more than
 * once); when the stage date is not there (the enquiry sits in that stage with no move recorded, or the stage was renamed after the move),
 * the day the enquiry is in that stage since; empty if it never was. The caller falls back to the confirmation date.
 */
export async function poStageDateOf(db: DB | Tx, leadId: string): Promise<string | null> {
  const [stage] = await db.select({ id: crmStages.id, name: crmStages.name }).from(crmStages).where(eq(crmStages.key, "receipt_of_po"));
  if (!stage) return null;
  const [ev] = await db
    .select({ at: leadEvents.createdAt })
    .from(leadEvents)
    .where(and(eq(leadEvents.leadId, leadId), inArray(leadEvents.type, ["STAGE", "REOPENED"]), sql`${leadEvents.data}->>'to' = ${stage.name}`))
    .orderBy(desc(leadEvents.createdAt))
    .limit(1);
  if (ev) return day(ev.at);
  const [l] = await db.select({ stageId: leads.stageId, at: leads.stageChangedAt }).from(leads).where(eq(leads.id, leadId));
  return l?.stageId === stage.id ? day(l.at) : null;
}

/** The dates the job card links to, for one project. */
export async function linkedDatesOf(db: DB | Tx, p: Pick<Project, "id" | "leadId" | "quotationId" | "confirmedAt" | "deptCode">): Promise<LinkedDates> {
  const links = noLinks();
  const [form] = await db.select().from(labFeasibility).where(eq(labFeasibility.leadId, p.leadId));
  if (form) links.feasibility = day(form.approvedAt) ?? day(form.checkedAt) ?? form.formDate;
  if (p.quotationId) {
    const [q] = await db.select({ d: quotations.quoteDate }).from(quotations).where(eq(quotations.id, p.quotationId));
    links.quotation = q?.d ?? null;
  }
  // The Receipt of PO stage date when there is one, otherwise the date the customer's confirmation was recorded.
  links.po = (await poStageDateOf(db, p.leadId)) ?? day(p.confirmedAt);
  links.materialIn = (await inwardOf(db, p.id)).firstOn;
  const plans = await db.select().from(projectPlans).where(eq(projectPlans.projectId, p.id));
  const starts = plans.map((x) => day(x.startedAt)).filter((x): x is string => !!x).sort();
  links.testStart = starts[0] ?? null;
  const started = plans.filter((x) => x.startedAt);
  // The test has ended when every plan that started has ended; the end date is the last of them.
  if (started.length && started.every((x) => x.endedAt)) links.testEnd = started.map((x) => day(x.endedAt)!).sort().at(-1) ?? null;
  const [out] = await db.select({ d: projectDeliveries.deliveredOn }).from(projectDeliveries).where(eq(projectDeliveries.projectId, p.id)).orderBy(desc(projectDeliveries.deliveredOn)).limit(1);
  links.materialOut = out?.d ?? null;
  // The testing report row shows the day the first report of the job was issued.
  const [r] = await db
    .select({ at: labReports.issuedAt })
    .from(labReports)
    .innerJoin(labJobCards, eq(labJobCards.id, labReports.cardId))
    .where(and(eq(labJobCards.projectId, p.id), or(eq(labReports.status, "ISSUED"), isNotNull(labReports.issuedAmendNo))))
    .orderBy(asc(labReports.issuedAt))
    .limit(1);
  links.report = day(r?.at);
  const [trf] = await db.select().from(trfForms).where(eq(trfForms.leadId, p.leadId)).orderBy(desc(trfForms.createdAt)).limit(1);
  if (trf) links.witness = { witnessed: trf.data.witness === "YES", by: trf.data.witnessingBody ?? "" };
  return links;
}
