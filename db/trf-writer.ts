/**
 * The Test Request Form (TRF), a stage of its own right after "NDA, if required" (decision of 22 Dec 2026, replacing decision 1 of 19 Dec):
 * made by the system when an enquiry is moved into the stage keyed "test_request_form" (once: a second arrival makes no second form), or on
 * request (the "Make the form now" button on the enquiry, "Make it again" for a second one). Moving into Contacted makes nothing. It is filled
 * in from the enquiry, the company and its contact people, kept as a Word file, put in the outbox to go to the customer, and the HOD
 * and Assistant Manager of the enquiry's department are told. Email is not connected yet, so the form waits in the outbox with a
 * preview and a download (lib/quotes/mail.ts). "TRF sent" and "TRF received" dates are recorded on the enquiry, and when the form has
 * not come back after the number of days set in Settings, the quotation person and the HOD are reminded. Kept free of Next.js imports.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { mailConnected, sendMail } from "@/lib/quotes/mail";
import { emptyPerson, trfDocx, trfEmail, trfFileName, type TrfData, type TrfPerson } from "@/lib/quotes/trf";
import { resolveApprovers } from "@/lib/org/approval-table";
import { withReason } from "@/lib/reason";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { reminderPeople } from "./activity-writer";
import { moduleIsOn } from "./module-switch";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { logLeadEvent } from "./lead-writer";
import { quoteBlockOf, type QuoteBlock } from "./quote-gate";
import { UserFacingError } from "./quote-writer";
import { QUOTE_STAGE_KEYS } from "./quote-acdri-writer";
import {
  appUsers,
  crmActivities,
  crmCompanies,
  crmCompanyTypes,
  crmContactEmails,
  crmContactPhones,
  crmContacts,
  crmCustomerTypes,
  crmLeadItems,
  crmStages,
  departments,
  deptPeople,
  leadDepartments,
  leads,
  quotations,
  quoteDeptSettings,
  services,
  settings,
  trfForms,
  trfOutbox,
} from "./schema";

const AREA = "Quotations";
/** ACDRI's Test Request Form stage: moving an enquiry into it builds the form, once. */
export const TRF_STAGE_KEY = "test_request_form";

const addr = (c: { addressLine1: string | null; addressLine2: string | null; city: string | null; pincode: string | null }) => [c.addressLine1, c.addressLine2, [c.city, c.pincode].filter(Boolean).join(" ")].filter((x): x is string => !!x && !!x.trim()).join(", ");

async function personOf(tx: Tx | DB, contactId: string | null | undefined): Promise<TrfPerson> {
  if (!contactId) return emptyPerson();
  const [c] = await tx.select().from(crmContacts).where(eq(crmContacts.id, contactId));
  if (!c) return emptyPerson();
  const [p] = await tx.select().from(crmContactPhones).where(eq(crmContactPhones.contactId, c.id)).orderBy(asc(crmContactPhones.sortOrder)).limit(1);
  const [e] = await tx.select().from(crmContactEmails).where(eq(crmContactEmails.contactId, c.id)).orderBy(asc(crmContactEmails.sortOrder)).limit(1);
  return { name: c.name, cell: p?.number ?? "", email: e?.email ?? "" };
}

/** The form's contents, filled in from what the system knows. Staff can still change nothing here: the Word file is edited by hand. */
export async function trfDataFor(tx: Tx | DB, leadId: string): Promise<{ data: TrfData; toEmail: string; contactName: string }> {
  const [lead] = await tx.select().from(leads).where(and(eq(leads.id, leadId), isNull(leads.deletedAt)));
  if (!lead) throw new UserFacingError("This enquiry could not be found. It may have been deleted.");
  const [s] = await tx.select().from(settings).where(eq(settings.id, 1));
  const [company] = lead.companyId ? await tx.select().from(crmCompanies).where(eq(crmCompanies.id, lead.companyId)) : [];
  const depts = (await tx.select({ c: leadDepartments.deptCode }).from(leadDepartments).where(eq(leadDepartments.leadId, leadId))).map((d) => d.c);
  const items = await tx.select({ i: crmLeadItems, service: services.name }).from(crmLeadItems).leftJoin(services, eq(services.id, crmLeadItems.serviceId)).where(eq(crmLeadItems.leadId, leadId)).orderBy(asc(crmLeadItems.sortOrder));
  const deptCode = items[0]?.i.deptCode ?? depts[0] ?? null;
  const [dept] = deptCode ? await tx.select({ name: departments.name }).from(departments).where(eq(departments.code, deptCode)) : [];
  const [ds] = deptCode ? await tx.select().from(quoteDeptSettings).where(eq(quoteDeptSettings.deptCode, deptCode)) : [];
  const technical = await personOf(tx, lead.contactId);
  const [acct] = company ? await tx.select().from(crmContacts).where(and(eq(crmContacts.companyId, company.id), eq(crmContacts.kind, "ACCOUNTS"), isNull(crmContacts.deletedAt))).limit(1) : [];
  const account = await personOf(tx, acct?.id);
  const types = company
    ? (await tx.select({ n: crmCustomerTypes.name }).from(crmCompanyTypes).innerJoin(crmCustomerTypes, eq(crmCustomerTypes.id, crmCompanyTypes.typeId)).where(eq(crmCompanyTypes.companyId, company.id))).map((t) => t.n.toLowerCase())
    : [];
  let hodName = "";
  if (deptCode) {
    const dir = await loadDirectory(tx);
    const head = resolveApprovers(["head_of:" + deptCode], {}, dir).userIds[0];
    if (head) hodName = (await tx.select({ n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, head)))[0]?.n ?? "";
  }
  const name = company?.name ?? lead.companyName;
  const data: TrfData = {
    enquiryNo: lead.leadNo,
    deptCode,
    deptName: dept?.name ?? "",
    header: { isoLine: s.quoteIsoLine, orgName: s.orgName, letterhead: s.quoteLetterhead, website: s.quoteWebsite },
    intro: ds?.trfIntro ?? "",
    dateSampleSent: null,
    dateSampleReceived: null,
    customerName: name,
    address: company ? addr(company) : lead.city ?? "",
    certificateName: name,
    gstin: company?.gstin ?? "",
    technical: technical.name ? technical : { name: lead.contactName, cell: lead.phone ?? "", email: lead.email ?? "" },
    account,
    hr: emptyPerson(),
    types: { msme: types.some((t) => t.includes("msme")), mccia: types.some((t) => t.includes("mccia")), oem: types.some((t) => t.includes("oem")) },
    returnable: "UNSET",
    statementOfConformity: "UNSET",
    decisionRule: "UNSET",
    preconditioning: "UNSET",
    preconditioningParams: "",
    witness: "UNSET",
    witnessingBody: "",
    items: items.length
      ? items.map(({ i, service }) => ({ description: i.description, batch: "", quantity: i.quantity ?? "", test: service ?? "", method: "", customerRequirement: "" }))
      : [{ description: lead.title, batch: "", quantity: "", test: "", method: "", customerRequirement: "" }],
    instructions: lead.notes ?? "",
    extraQuestions: (ds?.trfExtraQuestions ?? "").split("\n").map((q) => q.trim()).filter(Boolean),
    terms: s.trfTerms,
    hodName,
    footer: [s.quoteCin ? `CIN: ${s.quoteCin}` : "", s.quoteRegisteredOffice ? `Registered office: ${s.quoteRegisteredOffice}` : ""].filter(Boolean).join("   |   "),
  };
  const toEmail = technical.email || lead.email || account.email || "";
  return { data, toEmail, contactName: data.technical.name };
}

/** HOD and Assistant Manager of the enquiry's departments, as app users. */
export async function departmentPeopleOf(tx: Tx | DB, deptCodes: string[]): Promise<string[]> {
  if (!deptCodes.length) return [];
  const rows = await tx.select({ id: deptPeople.userId }).from(deptPeople).innerJoin(appUsers, eq(appUsers.id, deptPeople.userId)).where(and(inArray(deptPeople.deptCode, deptCodes), isNull(appUsers.deactivatedAt)));
  return [...new Set(rows.map((r) => r.id))];
}

/** Builds the TRF for an enquiry, queues the email, notifies the HOD and Assistant Manager. One form per enquiry unless `again` is set. */
export async function buildTrf(db: DB, leadId: string, userId: string | null, opts: { again?: boolean } = {}) {
  return db.transaction(async (tx) => {
    const [dup] = await tx.select({ id: trfForms.id }).from(trfForms).where(eq(trfForms.leadId, leadId)).limit(1);
    if (dup && !opts.again) throw new UserFacingError("A Test Request Form was already made for this enquiry.");
    const { data, toEmail, contactName } = await trfDataFor(tx, leadId);
    const [form] = await tx.insert(trfForms).values({ leadId, deptCode: data.deptCode, data, status: "DRAFT", createdBy: userId }).returning();
    const mail = trfEmail(data, contactName);
    let outboxId: string | null = null;
    if (toEmail) {
      const [o] = await tx.insert(trfOutbox).values({ trfId: form.id, leadId, toEmail, subject: mail.subject, body: mail.body }).returning({ id: trfOutbox.id });
      outboxId = o.id;
    }
    const depts = data.deptCode ? [data.deptCode] : [];
    const people = await departmentPeopleOf(tx, depts);
    await sendNotices(
      tx,
      "trf",
      people.map((id) => ({ userId: id, title: `Test Request Form made for ${data.enquiryNo}`, body: `${data.customerName}${data.deptName ? ` · ${data.deptName}` : ""}`, link: `/crm/enquiries/${leadId}`, key: `${form.id}` })),
    );
    await logLeadEvent(tx, leadId, "TRF", `Test Request Form made${toEmail ? ` and put in the outbox for ${toEmail}` : ". No email address was found, so it is not in the outbox"}. The department head and Assistant Manager were told.`, { trfId: form.id });
    await reportActivity(tx, { area: AREA, action: "trf", summary: `Test Request Form made for enquiry ${data.enquiryNo}.`, entityType: "lead", entityId: leadId });
    return { id: form.id, outboxId, toEmail };
  });
}

/**
 * After an enquiry moves: moving into the Test Request Form stage builds the form, only while Quotations is switched on. Moving into it
 * again, say after going back, never makes a second form (the message says it already exists; the card has "Make it again"). A move into
 * any other stage, Contacted included, builds nothing. Never throws: a move must not be undone by this.
 */
export async function afterMoveForQuotes(db: DB, leadId: string, stageId: string, userId: string | null): Promise<{ quoteStage: boolean; quoteBlock?: QuoteBlock | null; quotation?: { id: string; quoteNo: string } | null; trfBuilt: boolean; trfMessage: string | null }> {
  // Settings > Modules: with Quotations switched off, a move builds no form, sends no notices and offers no quotation.
  if (!(await moduleIsOn(db, "quotations"))) return { quoteStage: false, trfBuilt: false, trfMessage: null };
  const [stage] = await db.select({ key: crmStages.key }).from(crmStages).where(eq(crmStages.id, stageId));
  const quoteStage = !!stage?.key && (QUOTE_STAGE_KEYS as readonly string[]).includes(stage.key);
  if (stage?.key !== TRF_STAGE_KEY) {
    // The enquiry's newest quotation still in use: the screen offers to open it, not to make another (Issue #134).
    const [made] = quoteStage ? await db.select({ id: quotations.id, quoteNo: quotations.quoteNo }).from(quotations).where(and(eq(quotations.leadId, leadId), isNull(quotations.deletedAt), isNull(quotations.cancelledAt))).orderBy(desc(quotations.createdAt)).limit(1) : [];
    const [lead] = quoteStage && !made ? await db.select({ id: leads.id, isOutsourced: leads.isOutsourced }).from(leads).where(eq(leads.id, leadId)) : [];
    const quoteBlock = lead ? await quoteBlockOf(db, lead) : null;
    return { quoteStage, ...(quoteStage ? { quotation: made ?? null, quoteBlock } : {}), trfBuilt: false, trfMessage: null };
  }
  try {
    const r = await buildTrf(db, leadId, userId);
    return { quoteStage, trfBuilt: true, trfMessage: r.toEmail ? `Test Request Form made and put in the outbox for ${r.toEmail}.` : "Test Request Form made. The enquiry has no email address, so it is not in the outbox." };
  } catch (e) {
    return { quoteStage, trfBuilt: false, trfMessage: e instanceof UserFacingError ? e.message : null };
  }
}

// ---- Sent, received, sending -----------------------------------------------------------------------------------------------------------------

export async function markTrf(db: DB, leadId: string, what: "SENT" | "RECEIVED", on: string, userId: string, reason?: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw new UserFacingError("Please choose the date.");
  return db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leads).where(and(eq(leads.id, leadId), isNull(leads.deletedAt))).for("update");
    if (!lead) throw new UserFacingError("This enquiry could not be found.");
    const [form] = await tx.select().from(trfForms).where(eq(trfForms.leadId, leadId)).orderBy(desc(trfForms.createdAt)).limit(1);
    if (!form) throw new UserFacingError("There is no Test Request Form for this enquiry yet.");
    const today = todayInIndia();
    if (on > today) throw new UserFacingError("The date cannot be in the future.");
    if (what === "RECEIVED" && !lead.trfSentOn) throw new UserFacingError("Record when the form was sent first.");
    if (what === "RECEIVED" && lead.trfSentOn && on < lead.trfSentOn) throw new UserFacingError("The form cannot come back before it was sent.");
    const changing = what === "SENT" ? lead.trfSentOn : lead.trfReceivedOn;
    if (changing && reason == null) throw new UserFacingError("Please give a reason for changing the date.");
    await tx.update(leads).set(what === "SENT" ? { trfSentOn: on } : { trfReceivedOn: on }).where(eq(leads.id, leadId));
    await tx.update(trfForms).set({ status: what === "SENT" ? "SENT" : "RECEIVED" }).where(eq(trfForms.id, form.id));
    const text = `TRF ${what === "SENT" ? "sent" : "received"} on ${formatDate(on)}`;
    await logLeadEvent(tx, leadId, "TRF", reason ? withReason(`${text}.`, reason) : text, { trfId: form.id });
    await reportActivity(tx, { area: AREA, action: "trf", summary: reason ? withReason(`${text} (${lead.leadNo}).`, reason) : `${text} (${lead.leadNo}).`, entityType: "lead", entityId: leadId });
    void userId;
    return {};
  });
}

/** Sends one waiting email now (only when the mailbox is connected). */
export async function sendOutboxItem(db: DB, outboxId: string, userId: string) {
  if (!mailConnected()) throw new UserFacingError("Email is not connected yet, so nothing can be sent from here. Download the Word file and send it yourself.");
  const [o] = await db.select().from(trfOutbox).where(eq(trfOutbox.id, outboxId));
  if (!o) throw new UserFacingError("This email could not be found.");
  if (o.status === "SENT") throw new UserFacingError("This email was already sent.");
  const [form] = await db.select().from(trfForms).where(eq(trfForms.id, o.trfId));
  if (!form) throw new UserFacingError("The form could not be found.");
  try {
    await sendMail({ to: o.toEmail, subject: o.subject, body: o.body, attachment: { name: trfFileName(form.data.enquiryNo), bytes: await trfDocx(form.data) } });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "The email could not be sent.";
    await db.update(trfOutbox).set({ status: "FAILED", error: msg }).where(eq(trfOutbox.id, outboxId));
    throw new UserFacingError(msg);
  }
  await db.update(trfOutbox).set({ status: "SENT", sentAt: new Date(), error: null }).where(eq(trfOutbox.id, outboxId));
  await markTrf(db, o.leadId, "SENT", todayInIndia(), userId, undefined).catch(() => undefined);
}

// ---- The reminder ----------------------------------------------------------------------------------------------------------------------------

/**
 * Enquiries whose form went out more than the Settings number of days ago and has not come back: the quotation person and the head of
 * the department are reminded, once per enquiry (a bell notice and a planned follow-up). Empty setting = no reminders.
 */
export async function sendTrfReminders(db: DB, now: Date = new Date()): Promise<{ reminded: number }> {
  const [s] = await db.select({ days: settings.trfReminderDays }).from(settings).where(eq(settings.id, 1));
  if (!s?.days || s.days < 1) return { reminded: 0 };
  const today = todayInIndia(now);
  const cutoff = new Date(`${today}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - s.days);
  const limit = cutoff.toISOString().slice(0, 10);
  const due = await db
    .select({ id: leads.id, leadNo: leads.leadNo, company: leads.companyName, sentOn: leads.trfSentOn })
    .from(leads)
    .where(and(isNotNull(leads.trfSentOn), isNull(leads.trfReceivedOn), isNull(leads.trfRemindedAt), isNull(leads.deletedAt), lte(leads.trfSentOn, limit)))
    .limit(200);
  let reminded = 0;
  for (const l of due) {
    const done = await db.transaction(async (tx) => {
      // Claim it first, so two runs at once remind only once.
      const [c] = await tx.update(leads).set({ trfRemindedAt: now }).where(and(eq(leads.id, l.id), isNull(leads.trfRemindedAt))).returning({ id: leads.id });
      if (!c) return false;
      const people = await reminderPeople(tx, l.id);
      const note = `Reminder: the Test Request Form of ${l.leadNo} (${l.company}) was sent on ${formatDate(l.sentOn as string)} and has not come back.`;
      for (const p of people) await tx.insert(crmActivities).values({ leadId: l.id, type: "FOLLOW_UP", dueDate: today, note, assignedTo: p.memberId });
      const members = people.length ? await tx.select({ id: appUsers.id }).from(appUsers).where(inArray(appUsers.teamMemberId, people.map((p) => p.memberId))) : [];
      await sendNotices(tx, "trf", members.map((m) => ({ userId: m.id, title: `TRF not back: ${l.leadNo}`, body: note, link: `/crm/enquiries/${l.id}`, key: `${l.id}:reminder` })));
      await logLeadEvent(tx, l.id, "TRF", `Reminder sent to the quotation person and the department head: the Test Request Form has not come back after ${s.days} days.`);
      return true;
    });
    if (done) reminded++;
  }
  void sql;
  return { reminded };
}
