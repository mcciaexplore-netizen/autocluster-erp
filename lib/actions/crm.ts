"use server";

import { blobEnv } from "@/lib/blob";
import { logActivity } from "@/lib/activity";
import { cleanReason, withReason } from "@/lib/reason";
import { and, eq, inArray } from "drizzle-orm";
import { appUsers, crmActivities, crmLeadEmails, crmStages, files, leadFiles, leads } from "@/db/schema";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { addListItem } from "@/db/crm-lists-writer";
import { linkLeadToCustomer } from "@/db/lead-links";
import { cancelActivity, markActivityDone, planActivity } from "@/db/activity-writer";
import { noticeNewEnquiry } from "@/db/crm-enquiry-notices";
import { attachEmailToLead, removeEmailFromLead } from "@/db/crm-email-writer";
import { earlierEnquiriesOf, findInboxEmail } from "@/lib/crm-m3-data";
import type { AsksPrefill, StageAsk } from "@/lib/crm/stage-asks";
import { START_STAGE_KEY } from "@/lib/crm/start-with";
import { addStage, deleteStage, moveStage, renameStage, reorderStages, setStageColor, setStageFolded, setStageProbability } from "@/db/stage-writer";
import { todayInIndia } from "@/lib/tickets";
import {
  addLeadNote,
  logLeadEvent,
  findDuplicates,
  logLeadContact,
  updateLead,
  type Duplicates,
  bulkAddTag,
  bulkMove,
  createLead,
  deleteLeads,
  moveLead,
  NeedsAnswers,
  restoreLeads,
  setLeadPriority,
  type MoveResult,
} from "@/db/lead-writer";
import { settlePoQuery } from "@/db/po-check";
import { UserFacingError } from "@/db/quote-writer";
import { afterMoveForQuotes } from "@/db/trf-writer";
import { allow, signedInUser } from "@/lib/auth/guard";
import type { Permission } from "@/lib/auth/permissions";
import { mobileAndEmail } from "@/lib/crm/contact";
import { getLeadDetail, type LeadDetail } from "@/lib/crm-data";
import { assertLeadsInScope, assertNewLeadInScope, leadScopeOf } from "@/lib/crm/lead-scope";
import { afterStageChange } from "@/lib/crm/website-notify";
import { leadFormSchema, leadInputFromForm, type LeadFormValues } from "@/lib/validation/lead";

/** A refusal may also say which questions the stage still needs answered (the screens then ask them). */
type Result<T> = { ok: true; data: T } | { ok: false; message: string; needs?: StageAsk[]; prefill?: AsksPrefill };

const id = z.string().uuid();
const idList = z.array(id).min(1, { message: "Please tick at least one enquiry." }).max(500);

async function run<T>(perm: Permission | Permission[], fn: () => Promise<T>): Promise<Result<T>> {
  const g = await allow(perm);
  if (!g.ok) return { ok: false, message: g.message };
  try {
    const data = await fn();
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof NeedsAnswers) return { ok: false, message: e.message, needs: e.needs, prefill: { ...e.prefill, uploadEnv: blobEnv() } };
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? "Please check the details." };
    console.error(e);
    return { ok: false, message: "We couldn't save that right now. Please try again." };
  }
}

const quickAdd = z.object({
  stageId: id,
  sourceId: z.string().max(100),
  title: z.string().max(300),
  companyName: z.string().max(200),
  contactName: z.string().max(200),
  mobile: z.string().max(40),
  email: z.string().max(200),
  customerTypeId: z.string().max(100).default(""),
});
export type QuickAddInput = z.input<typeof quickAdd>;

/** An HOD may only change their departments' enquiries (and ones assigned to them). */
async function editScope() {
  const me = await signedInUser();
  return me ? leadScopeOf(me, "crm.edit") : null;
}
async function inScope(leadIds: string[]) {
  await assertLeadsInScope(await editScope(), leadIds);
}
async function activityLead(activityId: string) {
  const [a] = await db.select({ leadId: crmActivities.leadId }).from(crmActivities).where(eq(crmActivities.id, activityId));
  if (a?.leadId) await inScope([a.leadId]);
}

export async function quickAddLeadAction(input: QuickAddInput) {
  return run("crm.edit", async () => {
    const v = quickAdd.parse(input);
    if (!v.sourceId) throw new UserFacingError("Please choose where the enquiry came from (the source).");
    // Quick add has no department: an HOD's new enquiry is assigned to them, so they keep seeing it.
    const scope = await editScope();
    // Staff quick add needs both a mobile number and an email (the website and imports stay flexible).
    const contact = mobileAndEmail(v.mobile, v.email);
    if (contact.problem) throw new UserFacingError(contact.problem);
    const lead = await createLead(db, {
      stageId: v.stageId,
      sourceId: id.parse(v.sourceId),
      title: v.title,
      companyName: v.companyName,
      contactName: v.contactName,
      phone: contact.phone,
      email: contact.email,
      requireContact: true,
      customerTypeIds: v.customerTypeId ? [id.parse(v.customerTypeId)] : [],
      requireCustomerType: true,
      // Test Request Form and Feasibility Check need the full form's questions, so a quick add there is refused (the board opens the full form).
      start: {},
      assignedTo: scope ? scope.memberId : null,
    });
    return { id: lead.id, leadNo: lead.leadNo };
  });
}

/** What the person answered when a stage asked something (GST details, what is pending, how the customer confirmed). */
const answersSchema = z
  .object({
    gst: z.object({ registered: z.boolean(), gstin: z.string().max(20).nullish(), stateCode: z.string().max(2).nullish() }).optional(),
    pending: z.string().max(2000).nullish(),
    confirmation: z
      .object({ kind: z.string().max(20), note: z.string().max(1000), po: z.object({ number: z.string().max(60), date: z.string().max(10), amount: z.string().max(30), fileId: z.string().uuid().nullish() }).nullish() })
      // Confirmed by PO: its number, date and amount are asked, so that it can be compared with the quotation.
      .refine((c) => c.kind !== "PO" || !!c.po, { message: "Please enter the PO number, date and amount." })
      .optional(),
  })
  .optional();
export type StageAnswers = z.input<typeof answersSchema>;

export async function moveLeadAction(leadId: string, stageId: string, lost?: { reasonId: string; note?: string | null }, answers?: StageAnswers): Promise<Result<MoveResult>> {
  return run("crm.edit", async () => {
    await inScope([id.parse(leadId)]);
    const a = answersSchema.parse(answers);
    const r = await moveLead(db, id.parse(leadId), id.parse(stageId), { lostReasonId: lost?.reasonId ?? null, lostNote: lost?.note ?? null, requireOtherNote: true, gst: a?.gst, pending: a?.pending, confirmation: a?.confirmation });
    if (r.changed) await afterStageChange(db, [r.leadId]);
    // Quotations (Module 4): the Test Request Form step builds the form; the quotation steps offer a quotation.
    if (r.changed) return { ...r, ...(await afterMoveForQuotes(db, r.leadId, id.parse(stageId), (await signedInUser())?.id ?? null)) };
    return r;
  });
}

/** The PO did not match the quotation, and it has been sorted out with the customer. */
export async function settlePoQueryAction(leadId: string, note: string) {
  return run("crm.edit", async () => {
    await inScope([id.parse(leadId)]);
    await settlePoQuery(db, id.parse(leadId), z.string().max(2000).parse(note));
  });
}

export async function setLeadPriorityAction(leadId: string, priority: number) {
  return run("crm.edit", async () => {
    await inScope([id.parse(leadId)]);
    return setLeadPriority(db, id.parse(leadId), z.number().int().min(0).max(3).parse(priority));
  });
}

export async function bulkMoveAction(leadIds: string[], stageId: string, lost?: { reasonId: string; note?: string | null }) {
  return run("crm.edit", async () => {
    await inScope(idList.parse(leadIds));
    const r = await bulkMove(db, idList.parse(leadIds), id.parse(stageId), { lostReasonId: lost?.reasonId ?? null, lostNote: lost?.note ?? null, requireOtherNote: true });
    await afterStageChange(db, idList.parse(leadIds));
    return r;
  });
}

export async function bulkAddTagAction(leadIds: string[], tagId: string) {
  return run("crm.edit", async () => {
    await inScope(idList.parse(leadIds));
    return bulkAddTag(db, idList.parse(leadIds), id.parse(tagId));
  });
}

/** Deleting an enquiry needs a reason (ACDRI's rule everywhere). It goes into the Activity log, which the History pop-up shows. */
export async function deleteLeadsAction(leadIds: string[], reason: string) {
  return run("crm.delete", async () => {
    const why = cleanReason(reason);
    if (!why.ok) throw new UserFacingError(why.message);
    const ids = idList.parse(leadIds);
    await inScope(ids);
    const r = await deleteLeads(db, ids);
    for (const leadId of ids) await logActivity({ area: "CRM", action: "deleted", summary: withReason("Enquiry deleted.", why.reason), entityType: "lead", entityId: leadId, data: { reason: why.reason } });
    return r;
  });
}

export async function restoreLeadsAction(leadIds: string[]) {
  return run("crm.delete", async () => {
    await inScope(idList.parse(leadIds));
    return restoreLeads(db, idList.parse(leadIds));
  });
}


// ---- full form, detail panel ----------------------------------------------------------------

export async function loadLeadDetail(leadId: string): Promise<Result<LeadDetail>> {
  const g = await allow("crm.view");
  if (!g.ok) return { ok: false, message: g.message };
  const parsed = id.safeParse(leadId);
  const d = parsed.success ? await getLeadDetail(parsed.data) : null;
  return d ? { ok: true, data: d } : { ok: false, message: "This enquiry could not be found. It may have been deleted." };
}

/** An enquiry dated before today is a backdated entry and needs a reason. */
export async function createLeadAction(values: LeadFormValues, emailMessageId?: string | null, backdateReason?: string | null) {
  return run("crm.edit", async () => {
    const v = leadFormSchema.parse(values);
    const backdated = !!v.enquiryDate && v.enquiryDate < todayInIndia();
    const why = backdated ? cleanReason(backdateReason) : null;
    if (why && !why.ok) throw new UserFacingError("The enquiry is dated before today. " + why.message);
    if (!v.items.length) throw new UserFacingError("Please add at least one item, and choose its department.");
    const input = leadInputFromForm(v);
    // "Expected value" and "Assigned to" are no longer on the form.
    input.expectedValuePaise = null;
    input.assignedTo = null;
    assertNewLeadInScope(await editScope(), input.deptCodes ?? [], input.assignedTo);
    if (v.startWith !== "NORMAL") {
      const [stage] = await db.select({ id: crmStages.id }).from(crmStages).where(eq(crmStages.key, START_STAGE_KEY[v.startWith]));
      if (!stage) throw new UserFacingError("The board has no such step any more. Please choose Normal under “Start with”.");
      input.stageId = stage.id;
    }
    const start = v.startWith === "NORMAL" ? {} : { gst: { registered: v.gstRegistered === "yes", gstin: v.gstRegistered === "yes" ? v.gstin : null, stateCode: v.gstRegistered === "no" ? v.stateCode || null : null }, pending: v.pendingDetails };
    const lead = await createLead(db, { ...input, requireCustomerType: true, start });
    if (why?.ok) await logActivity({ area: "CRM", action: "backdated", summary: withReason(`Enquiry dated ${v.enquiryDate}, before the day it was entered.`, why.reason), entityType: "lead", entityId: lead.id, data: { reason: why.reason } });
    // An enquiry made from an Outlook email keeps the email: it is re-read from the inbox here, never taken from the browser.
    if (emailMessageId) {
      const email = await findInboxEmail(z.string().max(500).parse(emailMessageId));
      if (email) await attachEmailToLead(db, lead.id, email);
    }
    const me = (await signedInUser())?.id ?? null;
    await noticeNewEnquiry(db, lead.id, me);
    // Starting at Test Request Form is an arrival there: the form is made once, as after a move.
    const { trfMessage } = await afterMoveForQuotes(db, lead.id, lead.stageId, me);
    return { id: lead.id, leadNo: lead.leadNo, trfMessage };
  });
}

/** Editing an enquiry needs a reason (ACDRI's rule everywhere), kept in the Activity log next to what changed. */
export async function updateLeadAction(leadId: string, values: LeadFormValues, reason: string) {
  return run("crm.edit", async () => {
    const why = cleanReason(reason);
    if (!why.ok) throw new UserFacingError(why.message);
    await inScope([id.parse(leadId)]);
    const v = leadFormSchema.parse(values);
    const input = leadInputFromForm(v);
    // "Expected value" and "Assigned to" are no longer on the form: an enquiry keeps what it already has.
    const [kept] = await db.select({ v: leads.expectedValue, a: leads.assignedTo, c: leads.expectedCloseDate }).from(leads).where(eq(leads.id, id.parse(leadId)));
    input.expectedValuePaise = kept?.v ?? null;
    input.assignedTo = kept?.a ?? null;
    assertNewLeadInScope(await editScope(), input.deptCodes ?? [], input.assignedTo);
    // "Expected close date" is not on the form any more either; a saved date stays as it is (issue #35).
    const r = await updateLead(db, id.parse(leadId), { ...input, expectedCloseDate: kept?.c ?? null });
    if (r.changed) await logActivity({ area: "CRM", action: "edited", summary: withReason("Enquiry edited.", why.reason), entityType: "lead", entityId: id.parse(leadId), data: { reason: why.reason } });
    if (r.moved?.changed) await afterStageChange(db, [id.parse(leadId)]);
    return { changed: r.changed, moved: r.moved };
  });
}

export async function addLeadNoteAction(leadId: string, note: string) {
  return run("crm.edit", async () => {
    await inScope([id.parse(leadId)]);
    return addLeadNote(db, id.parse(leadId), z.string().max(5000).parse(note));
  });
}

export async function logLeadContactAction(leadId: string, kind: "CALL" | "WHATSAPP" | "EMAIL") {
  return run("crm.edit", async () => {
    await inScope([id.parse(leadId)]);
    return logLeadContact(db, id.parse(leadId), z.enum(["CALL", "WHATSAPP", "EMAIL"]).parse(kind));
  });
}

const dupQuery = z.object({
  phone: z.string().max(30).nullish(),
  email: z.string().max(200).nullish(),
  companyName: z.string().max(200).nullish(),
  excludeLeadId: z.string().uuid().nullish(),
  excludeCustomerId: z.string().uuid().nullish(),
});

/** Read-only: customers and enquiries with the same mobile, email or company name. */
export async function findDuplicatesAction(q: z.input<typeof dupQuery>): Promise<Result<Duplicates>> {
  const g = await allow("crm.view");
  if (!g.ok) return { ok: false, message: g.message };
  const parsed = dupQuery.safeParse(q);
  if (!parsed.success) return { ok: true, data: { customers: [], leads: [] } };
  return { ok: true, data: await findDuplicates(db, parsed.data) };
}

/** "Pick or type a new tag" in the enquiry form. */
export async function createTagAction(name: string) {
  return run("crm.edit", async () => {
    const tag = { id: await addListItem(db, "tags", { name: z.string().max(200).parse(name) }), name: name.trim().replace(/\s+/g, " ") };
    await logActivity({ area: "CRM", action: "tag", summary: `Added tag "${tag.name}"`, entityType: "settings", entityId: null });
    return tag;
  });
}

// ---- activities ---------------------------------------------------------------------------

const planSchema = z.object({
  leadId: id,
  type: z.enum(["CALL", "MEETING", "EMAIL", "WHATSAPP", "SITE_VISIT", "FOLLOW_UP"], { message: "Please choose the type of activity." }),
  dueDate: z.string().max(10),
  dueTime: z.string().max(8).nullish(),
  note: z.string().max(2000).nullish(),
  assignedTo: z.string().uuid().nullable(),
  /** A follow-up also reminds the quotation person and the department head. */
  remindOthers: z.boolean().optional(),
});
export type PlanActivityInput = z.input<typeof planSchema>;

export async function planActivityAction(input: PlanActivityInput) {
  return run("crm.edit", async () => {
    const v = planSchema.parse(input);
    await inScope([v.leadId]);
    const a = await planActivity(db, v, todayInIndia());
    return { id: a.id };
  });
}

export async function markActivityDoneAction(activityId: string, outcome: string) {
  return run("crm.edit", async () => {
    await activityLead(id.parse(activityId));
    return markActivityDone(db, id.parse(activityId), z.string().max(2000).parse(outcome));
  });
}

export async function cancelActivityAction(activityId: string) {
  return run("crm.edit", async () => {
    await activityLead(id.parse(activityId));
    return cancelActivity(db, id.parse(activityId));
  });
}

// ---- stages (Edit stages panel and the column menu) -------------------------------------------

/** Changing the pipeline stages needs "crm.stages". */
async function pipeline<T>(fn: () => Promise<T>) {
  return run("crm.stages", fn);
}
const stageName = z.string().max(200);

export async function setStageFoldedAction(stageId: string, folded: boolean) {
  return pipeline(() => setStageFolded(db, id.parse(stageId), z.boolean().parse(folded)));
}
export async function renameStageAction(stageId: string, name: string) {
  return pipeline(() => renameStage(db, id.parse(stageId), stageName.parse(name)));
}
export async function setStageColorAction(stageId: string, color: string) {
  return pipeline(() => setStageColor(db, id.parse(stageId), z.string().max(20).parse(color)));
}
export async function setStageProbabilityAction(stageId: string, probability: number) {
  return pipeline(() => setStageProbability(db, id.parse(stageId), z.number().parse(probability)));
}
export async function addStageAction(name: string, color?: string) {
  return pipeline(async () => {
    const s = await addStage(db, stageName.parse(name), color);
    return { id: s.id, name: s.name };
  });
}
export async function reorderStagesAction(orderedIds: string[]) {
  return pipeline(() => reorderStages(db, z.array(id).max(50).parse(orderedIds)));
}
export async function moveStageAction(stageId: string, dir: -1 | 1) {
  return pipeline(() => moveStage(db, id.parse(stageId), z.union([z.literal(-1), z.literal(1)]).parse(dir)));
}
export async function deleteStageAction(stageId: string, moveToId: string | null) {
  return pipeline(() => deleteStage(db, id.parse(stageId), moveToId ? id.parse(moveToId) : null));
}

// ---- links to customers and quotations --------------------------------------------------------

/** After "Convert to customer": links the enquiry to the customer just saved. */
export async function linkLeadToCustomerAction(leadId: string, customerId: string) {
  return run("crm.edit", async () => {
    await inScope([id.parse(leadId)]);
    return linkLeadToCustomer(db, id.parse(leadId), id.parse(customerId));
  });
}

/** Home "Today's activities": only my tasks, or everyone's. Kept per person; only for people who may change the pipeline stages (Admin, Manager). */
export async function setTodayViewAction(view: "MINE" | "EVERYONE"): Promise<{ ok: true } | { ok: false; message: string }> {
  const g = await allow("crm.stages");
  if (!g.ok) return g;
  if (view !== "MINE" && view !== "EVERYONE") return { ok: false, message: "Choose Mine or Everyone." };
  await db.update(appUsers).set({ todayView: view }).where(eq(appUsers.id, g.me.id));
  revalidatePath("/");
  return { ok: true };
}

// ---- files and emails on an enquiry (Module 3) ---------------------------------------------------------------------

const attachSchema = z.object({ fileId: id, label: z.string().trim().max(80) });

/** Attaches files already uploaded (kind CRM) to an enquiry: drawings, STEP / IGES / STL files, a PO copy. */
export async function attachFilesToLeadAction(leadId: string, list: { fileId: string; label: string }[]) {
  return run("crm.edit", async () => {
    await inScope([id.parse(leadId)]);
    const rows = z.array(attachSchema).min(1, { message: "Please choose a file first." }).max(20).parse(list);
    const found = await db.select({ id: files.id, kind: files.kind }).from(files).where(inArray(files.id, rows.map((r) => r.fileId)));
    if (found.length !== new Set(rows.map((r) => r.fileId)).size || found.some((f) => f.kind !== "CRM")) throw new UserFacingError("One of the files could not be found. Please upload it again.");
    await db.insert(leadFiles).values(rows.map((r) => ({ leadId: id.parse(leadId), fileId: r.fileId, label: r.label || "Attachment" }))).onConflictDoNothing();
    await logLeadEvent(db, id.parse(leadId), "FILES", `${rows.length === 1 ? "A file was" : `${rows.length} files were`} attached`);
    return { added: rows.length };
  });
}

export async function removeLeadFileAction(leadId: string, fileId: string, reason: string) {
  return run("crm.edit", async () => {
    const why = cleanReason(reason);
    if (!why.ok) throw new UserFacingError(why.message);
    await inScope([id.parse(leadId)]);
    const r = await db.delete(leadFiles).where(and(eq(leadFiles.leadId, id.parse(leadId)), eq(leadFiles.fileId, id.parse(fileId)))).returning({ id: leadFiles.fileId });
    if (!r.length) throw new UserFacingError("This file could not be found.");
    await logLeadEvent(db, id.parse(leadId), "FILES", withReason("A file was removed from the enquiry.", why.reason));
  });
}

/** Attaches one email of the Outlook inbox to an enquiry. The email is re-read from the inbox here. */
export async function attachEmailAction(leadId: string, messageId: string) {
  return run("crm.edit", async () => {
    await inScope([id.parse(leadId)]);
    const email = await findInboxEmail(z.string().min(1).max(500).parse(messageId));
    if (!email) throw new UserFacingError("This email is no longer in the inbox. Please refresh the page.");
    await attachEmailToLead(db, id.parse(leadId), email);
  });
}

export async function removeEmailAction(emailRowId: string, reason: string) {
  return run("crm.edit", async () => {
    const why = cleanReason(reason);
    if (!why.ok) throw new UserFacingError(why.message);
    const [e] = await db.select({ leadId: crmLeadEmails.leadId }).from(crmLeadEmails).where(eq(crmLeadEmails.id, id.parse(emailRowId)));
    if (e) await inScope([e.leadId]);
    // The reason goes into the enquiry's history with the removal itself (like a removed file).
    await removeEmailFromLead(db, id.parse(emailRowId), why.reason);
  });
}

/** Earlier enquiries of the same company (for the form's "they enquired before" note). */
export async function earlierEnquiriesAction(q: { companyId?: string | null; companyName?: string | null; excludeLeadId?: string | null }) {
  const g = await allow("crm.view");
  if (!g.ok) return g;
  const p = z.object({ companyId: z.string().uuid().nullish(), companyName: z.string().max(200).nullish(), excludeLeadId: z.string().uuid().nullish() }).safeParse(q);
  if (!p.success) return { ok: true as const, data: [] };
  return { ok: true as const, data: await earlierEnquiriesOf(g.me, p.data) };
}
