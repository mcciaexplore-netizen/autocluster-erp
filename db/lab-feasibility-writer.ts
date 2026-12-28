/**
 * Feasibility form (CRM stage 4): made from an enquiry, filled in by the department, checked and approved. One form per enquiry.
 * The customer details come from the enquiry and its company; the quotation number is read when the form is shown (it shows once there is
 * one); the dropdowns are Settings > Lab work lists. An outsourced job shows a placeholder for the vendor's feasibility (Module 8).
 */
import { and, asc, eq } from "drizzle-orm";
import { cleanReason, isNotFeasible } from "@/lib/lab/feasibility-reason";
import { LIMIT, tooLong } from "@/lib/lab/limits";
import { todayInIndia } from "@/lib/tickets";
import type { DB } from "./client";
import { approveDoc, beginEdit, checkDoc, lockDoc, sendBackDoc, stampPreparer } from "./lab-doc";
import { checkLabFiles, FEAS_ENTITY, labLog, nameOf } from "./lab-common";
import { ensureLabDefaults } from "./lab-defaults";
import { leadParty } from "./lab-links";
import { UserFacingError } from "./quote-writer";
import { crmLeadItems, departments, labFeasibility, labFeasibilityRows, labLists, projects } from "./schema";

export interface FeasibilityRowInput {
  scopeOfWork: string;
  technicalRequirement: string;
  capabilityAvailable: string;
  capabilityDetails: string;
  capabilitySpecification: string;
  specialRequirements: string;
  drawingFileId: string | null;
}
export interface FeasibilityInput {
  formDate: string;
  deptCode: string | null;
  customerName: string;
  customerAddress: string;
  contactPerson: string;
  contactNumber: string;
  email: string;
  technicalRequirement: string;
  isOutsourced: boolean;
  decision: string;
  /** Why it is not feasible: a value of the feasibility_reason list or "Other" (then reasonNote says why). Empty unless the decision is "not feasible". */
  reason?: string;
  reasonNote?: string;
  rows: FeasibilityRowInput[];
}

const MAX_ROWS = 50;

/** Opens the form of an enquiry, making it (from the enquiry, the company and the enquiry's items) when there is none yet. */
export async function openFeasibility(db: DB, leadId: string, userId: string, deptCode?: string | null): Promise<{ id: string; created: boolean }> {
  return db.transaction(async (tx) => {
    const [have] = await tx.select({ id: labFeasibility.id }).from(labFeasibility).where(eq(labFeasibility.leadId, leadId));
    if (have) return { id: have.id, created: false };
    const party = await leadParty(tx, leadId);
    if (!party) throw new UserFacingError("This enquiry could not be found.");
    const dept = deptCode || party.deptCodes[0] || null;
    if (dept) {
      const [d] = await tx.select().from(departments).where(eq(departments.code, dept));
      if (!d) throw new UserFacingError("This department could not be found.");
    }
    const [project] = await tx.select({ o: projects.isOutsourced }).from(projects).where(eq(projects.leadId, leadId));
    const by = await nameOf(tx, userId);
    const [form] = await tx
      .insert(labFeasibility)
      .values({ leadId, formDate: todayInIndia(), deptCode: dept, customerName: party.customerName, customerAddress: party.address, contactPerson: party.contactPerson, contactNumber: party.contactNumber, email: party.email, isOutsourced: project?.o ?? false, preparedBy: userId, preparedByName: by })
      .returning();
    const items = await tx.select().from(crmLeadItems).where(dept ? and(eq(crmLeadItems.leadId, leadId), eq(crmLeadItems.deptCode, dept)) : eq(crmLeadItems.leadId, leadId)).orderBy(asc(crmLeadItems.sortOrder));
    const rows = (items.length ? items : [null]).map((it, i) => ({ formId: form.id, sortOrder: i, scopeOfWork: (it?.description ?? "").slice(0, LIMIT.text), technicalRequirement: "" }));
    await tx.insert(labFeasibilityRows).values(rows);
    await labLog(tx, { type: FEAS_ENTITY, id: form.id }, "created", `${by} made the feasibility form for enquiry ${party.leadNo}.`);
    return { id: form.id, created: true };
  });
}

function clean(input: FeasibilityInput, lists: { available: string[]; decision: string[]; reason: string[] }, savedReason = ""): FeasibilityInput {
  const t = (v: unknown, max: number, what: string) => {
    const s = String(v ?? "").replace(/\r\n/g, "\n").trim();
    if (s.length > max) throw new UserFacingError(tooLong(what, max));
    return s;
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.formDate)) throw new UserFacingError("Please choose the date of the form.");
  if (input.rows.length > MAX_ROWS) throw new UserFacingError(`Please keep the form to ${MAX_ROWS} rows or fewer.`);
  const pick = (v: string, list: string[], what: string) => {
    const s = v.trim();
    if (s && !list.includes(s)) throw new UserFacingError(`Please choose ${what} from the list.`);
    return s;
  };
  const decision = pick(input.decision, lists.decision, "the decision");
  // Only a "not feasible" decision carries a reason; the others drop one that was typed before the decision changed.
  const why = cleanReason({ reason: input.reason ?? "", note: input.reasonNote ?? "" }, lists.reason, { required: isNotFeasible(decision), keep: savedReason });
  if ("problem" in why) throw new UserFacingError(why.problem);
  return {
    formDate: input.formDate,
    deptCode: input.deptCode || null,
    customerName: t(input.customerName, LIMIT.short, "the customer name"),
    customerAddress: t(input.customerAddress, LIMIT.line, "the address"),
    contactPerson: t(input.contactPerson, LIMIT.short, "the contact person"),
    contactNumber: t(input.contactNumber, 60, "the contact number"),
    email: t(input.email, 200, "the email"),
    technicalRequirement: t(input.technicalRequirement, LIMIT.text, "the technical requirement"),
    isOutsourced: !!input.isOutsourced,
    decision,
    reason: isNotFeasible(decision) ? why.reason : "",
    reasonNote: isNotFeasible(decision) ? why.note : "",
    rows: input.rows.map((r) => ({
      scopeOfWork: t(r.scopeOfWork, LIMIT.text, "the scope of work"),
      technicalRequirement: t(r.technicalRequirement, LIMIT.text, "the technical requirement"),
      capabilityAvailable: pick(r.capabilityAvailable, lists.available, "the capability"),
      capabilityDetails: t(r.capabilityDetails, LIMIT.text, "the capability details"),
      capabilitySpecification: t(r.capabilitySpecification, LIMIT.text, "the capability specification"),
      specialRequirements: t(r.specialRequirements, LIMIT.text, "the special requirements"),
      drawingFileId: r.drawingFileId || null,
    })),
  };
}

export async function activeLists(db: DB) {
  await ensureLabDefaults(db);
  const rows = await db.select().from(labLists).where(eq(labLists.isActive, true)).orderBy(asc(labLists.sortOrder), asc(labLists.value));
  const of = (key: string) => rows.filter((r) => r.listKey === key).map((r) => r.value);
  return { available: of("capability_available"), decision: of("feasibility_decision"), reason: of("feasibility_reason") };
}

/** Saves the form. A draft saves freely; a checked or approved form needs a reason (and an approved one becomes an amendment). */
export async function saveFeasibility(db: DB, id: string, raw: FeasibilityInput, userId: string, reason?: string | null) {
  const lists = await activeLists(db);
  const [saved] = await db.select({ reason: labFeasibility.reason }).from(labFeasibility).where(eq(labFeasibility.id, id));
  const v = clean(raw, lists, saved?.reason ?? "");
  return db.transaction(async (tx) => {
    const doc = await lockDoc(tx, FEAS_ENTITY, id);
    await checkLabFiles(tx, v.rows.map((r) => r.drawingFileId).filter((x): x is string => !!x), "A drawing could not be found. Please upload it again.");
    if (v.deptCode) {
      const [d] = await tx.select().from(departments).where(eq(departments.code, v.deptCode));
      if (!d) throw new UserFacingError("This department could not be found.");
    }
    const edit = await beginEdit(tx, FEAS_ENTITY, doc, userId, reason);
    await tx
      .update(labFeasibility)
      .set({ formDate: v.formDate, deptCode: v.deptCode, customerName: v.customerName, customerAddress: v.customerAddress, contactPerson: v.contactPerson, contactNumber: v.contactNumber, email: v.email, technicalRequirement: v.technicalRequirement, isOutsourced: v.isOutsourced, decision: v.decision, reason: v.reason, reasonNote: v.reasonNote, updatedAt: new Date() })
      .where(eq(labFeasibility.id, id));
    await tx.delete(labFeasibilityRows).where(eq(labFeasibilityRows.formId, id));
    if (v.rows.length) await tx.insert(labFeasibilityRows).values(v.rows.map((r, i) => ({ formId: id, sortOrder: i, ...r })));
    await stampPreparer(tx, FEAS_ENTITY, id, userId);
    if (!edit.note) await labLog(tx, { type: FEAS_ENTITY, id }, "saved", `${await nameOf(tx, userId)} saved the feasibility form${v.decision ? ` (decision: ${v.decision})` : ""}.`);
    return { id, amendment: edit.amendment };
  });
}

export const checkFeasibility = (db: DB, id: string, userId: string) => db.transaction((tx) => checkDoc(tx, FEAS_ENTITY, id, userId));
export const approveFeasibility = (db: DB, id: string, userId: string) =>
  db.transaction(async (tx) => {
    const [f] = await tx.select().from(labFeasibility).where(eq(labFeasibility.id, id));
    if (f && !f.decision) throw new UserFacingError("Please record the overall feasibility decision before approving.");
    if (f && isNotFeasible(f.decision) && !f.reason) throw new UserFacingError("Please say why this is not feasible before approving.");
    await approveDoc(tx, FEAS_ENTITY, id, userId);
  });
export const sendBackFeasibility = (db: DB, id: string, userId: string, reason: string) => db.transaction((tx) => sendBackDoc(tx, FEAS_ENTITY, id, userId, reason));

/** The department of a form (for the permission check before anything is changed). */
export async function feasibilityDept(db: DB, id: string): Promise<string | null | undefined> {
  const [f] = await db.select({ d: labFeasibility.deptCode }).from(labFeasibility).where(eq(labFeasibility.id, id));
  return f ? f.d : undefined;
}

