/**
 * Writing CRM enquiries (leads). Kept free of Next.js imports so scripts and tests can use it.
 *
 * Rules enforced here:
 * - Enquiry numbers come from a counter row locked inside the transaction, so they are unique
 *   even when many are created at the same moment, and never reused.
 * - Moving to the Lost stage needs a lost reason. Moving to Won records when it was won.
 *   Moving a Won or Lost enquiry back to an open stage reopens it.
 * - Every change is written to the enquiry's history (lead_events).
 */
import { actorName, reportActivity } from "../lib/auth/actor";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { EMAIL_PROBLEM, EMAIL_RE, MOBILE_PROBLEM, normalizeMobile } from "@/lib/crm/contact";
import { companyKey } from "@/lib/crm/company-key";
import { CONFIRMATION_KINDS, CONFIRMATION_NOTE_MIN, isConfirmationKind } from "@/lib/crm/stage-asks";
import { BLOCKING_ASKS, cleanAsks, STATE_NEEDED, type AsksPrefill, type StageAsk } from "@/lib/crm/stage-asks";
import { isOtherName, NEED_EMAIL, NEED_MOBILE, OTHER_REASON_MIN, OTHER_REASON_PROBLEM, OTHER_TYPE_PROBLEM } from "@/lib/crm/companies";
import { START_ASKS, startWithOfStage } from "@/lib/crm/start-with";
import { decidesRate, NEED_CUSTOMER_TYPE } from "@/lib/quotes/rate-kind";
import { MOBILE_REGEX, stateByCode } from "@/lib/india";
import { customerPlace } from "@/lib/quotes/tax";
import { parseRupeesStrict } from "@/lib/quotes/strict-number";
import { financialYear, formatINRShort, formatQuoteNo } from "@/lib/pricing";
import { tooLongMessage } from "@/lib/plain-limits";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { moduleIsOn } from "./module-switch";
import { UserFacingError } from "./quote-writer";
import { customerOfCompany } from "./company-customer";
import { addCompanyTypes, ensureCompany, ensureCompanyAndContact, ensureContact, setCompanyGst, tagCompanyByHistory, type PartyOpts } from "./crm-company-writer";
import {
  crmCompanies,
  crmContacts,
  crmCustomerTypes,
  crmLeadItems,
  leadCustomerTypes,
  crmLostReasons,
  crmSources,
  crmStages,
  crmTags,
  customers,
  departments,
  leadCounters,
  leadDepartments,
  leadEvents,
  leadFiles,
  leads,
  leadServices,
  leadTags,
  services,
  settings,
  teamMembers,
  type CrmStage,
} from "./schema";

/** Old constant kept for scripts; records use actorName() (the signed-in person). */
export const ACTOR = "Demo User";
const ids = (list: string[]) => sql`any(${sql.param(list)}::uuid[])`;

export type Category = "OEM" | "TIER1" | "TIER2" | "MSME";

export interface LeadInput {
  title: string;
  sourceId?: string | null;
  stageId?: string | null;
  customerId?: string | null;
  companyName: string;
  contactName: string;
  designation?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  category?: Category | null;
  isMcciaMember?: boolean | null;
  mcciaMembershipId?: string | null;
  deptCodes?: string[];
  serviceIds?: number[];
  expectedValuePaise?: number | null;
  expectedCloseDate?: string | null;
  priority?: number;
  assignedTo?: string | null;
  tagIds?: string[];
  notes?: string | null;
  // ---- Module 3 (all optional, so quick add, the website, imports and scripts keep working as they were)
  /** Pick an existing company / contact person (the form does). When left out, the company is found or added by its name. */
  companyId?: string | null;
  contactId?: string | null;
  /** The upper-authority contact at the company for this enquiry. */
  seniorContactId?: string | null;
  /** The day the enquiry came in (YYYY-MM-DD); today when left out on a new enquiry. */
  enquiryDate?: string | null;
  /** Why the source is "Other". */
  sourceOtherReason?: string | null;
  /** The items asked about, each for a department (and one of its services). When given, they decide the enquiry's departments and services. */
  items?: LeadItemInput[];
  customerTypeIds?: string[];
  /** What the customer is, when one of the types is "Other". */
  customerTypeOther?: string | null;
  /** The full enquiry form: a mobile AND an email, a department, and a reason when the source is Other. */
  strict?: boolean;
  /** Quick add by staff: a mobile AND an email (nothing else is asked). The website and imports leave this off and stay flexible. */
  requireContact?: boolean;
  /** A new enquiry made by staff (the form, quick add): one of the customer types must choose the list rate (MSME, OEM, Tier 1 or Tier 2). */
  requireCustomerType?: boolean;
  /** A new enquiry made by staff: starting at Test Request Form or Feasibility Check passes over Contacted, so its questions are answered here. */
  start?: Pick<MoveOpts, "gst" | "pending">;
}

export interface LeadItemInput {
  deptCode: string;
  serviceId?: number | null;
  description?: string | null;
  quantity?: string | null;
}

// ---- small helpers -------------------------------------------------------------------

export { normalizeMobile };

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim().replace(/\s+/g, " ");
  return t || null;
};

/**
 * How much may be typed in each free-text field of an enquiry (the same numbers the form allows). The form cuts the text at these, but
 * the website, imports and quick add reach this writer too, so it checks them again, in plain words (issue #38).
 */
export const TEXT_LIMITS = { companyName: 200, contactName: 120, designation: 120, city: 80, mcciaMembershipId: 60, notes: 5000, lostNote: 1000 } as const;
const fits = (value: string | null | undefined, field: keyof typeof TEXT_LIMITS) => {
  if ((value ?? "").trim().length > TEXT_LIMITS[field]) throw new UserFacingError(tooLongMessage([field], TEXT_LIMITS[field]));
};

export async function logLeadEvent(db: DB | Tx, leadId: string, type: string, message: string, data?: Record<string, unknown>) {
  await db.insert(leadEvents).values({ leadId, type, message, data: data ?? null, createdBy: await actorName() });
  await reportActivity(db, { area: "CRM", action: type.toLowerCase().replace(/_/g, " "), summary: message, entityType: "lead", entityId: leadId });
}

/** Atomically takes the next enquiry number for a financial year. */
async function nextLeadSeq(tx: Tx, fy: string): Promise<number> {
  const [row] = await tx
    .insert(leadCounters)
    .values({ fy, lastSeq: 1 })
    .onConflictDoUpdate({ target: leadCounters.fy, set: { lastSeq: sql`${leadCounters.lastSeq} + 1` } })
    .returning({ seq: leadCounters.lastSeq });
  return row.seq;
}

export async function stagesInOrder(db: DB | Tx): Promise<CrmStage[]> {
  return db.select().from(crmStages).orderBy(asc(crmStages.sortOrder), asc(crmStages.createdAt));
}

/** Checks and tidies the enquiry details. Throws a plain-words error on the first problem. */
async function cleanInput(tx: Tx, input: LeadInput, before?: { phone: string | null; email: string | null; hadDepartments: boolean }) {
  const title = clean(input.title);
  if (!title) throw new UserFacingError("Please enter the enquiry title, e.g. “3D printing of 20 prototype parts”.");
  if (title.length > 200) throw new UserFacingError("Please keep the enquiry title under 200 characters.");
  fits(input.companyName, "companyName");
  fits(input.contactName, "contactName");
  fits(input.designation, "designation");
  fits(input.city, "city");
  fits(input.mcciaMembershipId, "mcciaMembershipId");
  fits(input.notes, "notes");
  const companyName = clean(input.companyName);
  if (!companyName) throw new UserFacingError("Please enter the company name.");
  const contactName = clean(input.contactName);
  if (!contactName) throw new UserFacingError("Please enter the contact person's name.");
  const phone = normalizeMobile(input.phone);
  if (phone && !MOBILE_REGEX.test(phone)) throw new UserFacingError(MOBILE_PROBLEM);
  const email = clean(input.email)?.toLowerCase() ?? null;
  if (email && !EMAIL_RE.test(email)) throw new UserFacingError(EMAIL_PROBLEM);
  if (!phone && !email) throw new UserFacingError("Please enter a mobile number or an email address, so we can reach them.");
  // The full form needs a mobile AND an email. An older enquiry saved before this rule can still be edited as it is;
  // changing its contact details brings the rule in.
  if ((input.strict || input.requireContact) && !(before && before.phone === phone && before.email === email)) {
    if (!phone) throw new UserFacingError(NEED_MOBILE);
    if (!email) throw new UserFacingError(NEED_EMAIL);
  }
  const priority = input.priority ?? 0;
  if (!Number.isInteger(priority) || priority < 0 || priority > 3) throw new UserFacingError("Priority must be 0 to 3 stars.");
  const value = input.expectedValuePaise ?? null;
  if (value != null && (!Number.isSafeInteger(value) || value < 0)) throw new UserFacingError("The expected value doesn't look right.");
  const close = input.expectedCloseDate || null;
  if (close && !/^\d{4}-\d{2}-\d{2}$/.test(close)) throw new UserFacingError("The expected close date doesn't look right.");

  if (input.customerId) {
    const [c] = await tx.select({ id: customers.id, deletedAt: customers.deletedAt }).from(customers).where(eq(customers.id, input.customerId));
    if (!c || c.deletedAt) throw new UserFacingError("The linked customer could not be found.");
  }
  if (input.assignedTo) {
    const [m] = await tx.select({ id: teamMembers.id }).from(teamMembers).where(eq(teamMembers.id, input.assignedTo));
    if (!m) throw new UserFacingError("That team member could not be found.");
  }
  const items = input.items ? await cleanItems(tx, input.items) : null;
  const deptCodes = [...new Set(items ? items.map((i) => i.deptCode) : (input.deptCodes ?? []))];
  if (input.strict && !deptCodes.length && (!before || before.hadDepartments)) throw new UserFacingError("Please choose the department this enquiry is for.");
  if (deptCodes.length) {
    const found = await tx.select({ code: departments.code }).from(departments).where(and(inArray(departments.code, deptCodes), eq(departments.isLab, true)));
    if (found.length !== deptCodes.length) throw new UserFacingError("One of the departments could not be found.");
  }
  const serviceIds = [...new Set(items ? items.flatMap((i) => (i.serviceId ? [i.serviceId] : [])) : (input.serviceIds ?? []))];
  if (serviceIds.length) {
    const found = await tx.select({ id: services.id }).from(services).where(inArray(services.id, serviceIds));
    if (found.length !== serviceIds.length) throw new UserFacingError("One of the services could not be found.");
  }
  const tagIds = [...new Set(input.tagIds ?? [])];
  if (tagIds.length) {
    const found = await tx.select({ id: crmTags.id }).from(crmTags).where(inArray(crmTags.id, tagIds));
    if (found.length !== tagIds.length) throw new UserFacingError("One of the tags could not be found.");
  }
  const membership = input.isMcciaMember ? clean(input.mcciaMembershipId) : null;
  const customerTypeIds = input.customerTypeIds ? [...new Set(input.customerTypeIds)] : null;
  if (customerTypeIds?.length) {
    const found = await tx.select({ id: crmCustomerTypes.id, name: crmCustomerTypes.name }).from(crmCustomerTypes).where(inArray(crmCustomerTypes.id, customerTypeIds));
    if (found.length !== customerTypeIds.length) throw new UserFacingError("One of the customer types could not be found.");
    if (input.requireCustomerType && !found.some((t) => decidesRate(t.name))) throw new UserFacingError(NEED_CUSTOMER_TYPE);
  } else if (input.requireCustomerType) throw new UserFacingError(NEED_CUSTOMER_TYPE);
  const enquiryDate = input.enquiryDate || null;
  if (enquiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(enquiryDate)) throw new UserFacingError("The enquiry date doesn't look right.");
  if (enquiryDate && enquiryDate > todayInIndia()) throw new UserFacingError("The enquiry date can't be in the future.");

  return {
    row: {
      title,
      customerId: input.customerId || null,
      companyName,
      contactName,
      designation: clean(input.designation),
      phone,
      email,
      city: clean(input.city),
      category: input.category ?? null,
      isMcciaMember: input.isMcciaMember ?? null,
      mcciaMembershipId: membership,
      priority,
      expectedValue: value,
      expectedCloseDate: close,
      assignedTo: input.assignedTo || null,
      notes: clean(input.notes) ? (input.notes ?? "").trim() : null,
    },
    deptCodes,
    serviceIds,
    tagIds,
    items,
    customerTypeIds,
    enquiryDate,
  };
}

// ---- Module 3: items, company link, "Other" reason ----------------------------------------------------------------------

const MAX_ITEMS = 20;

/** Items of an enquiry, tidied: each for a department; a service must belong to that department. */
async function cleanItems(tx: Tx, list: LeadItemInput[]) {
  if (list.length > MAX_ITEMS) throw new UserFacingError(`Please keep to ${MAX_ITEMS} items in one enquiry. Add the rest as another enquiry.`);
  const svcIds = [...new Set(list.flatMap((i) => (i.serviceId ? [i.serviceId] : [])))];
  const owners = svcIds.length ? new Map((await tx.select({ id: services.id, dept: services.deptCode }).from(services).where(inArray(services.id, svcIds))).map((s) => [s.id, s.dept])) : new Map<number, string>();
  return list.map((i, n) => {
    const deptCode = (i.deptCode ?? "").trim();
    if (!deptCode) throw new UserFacingError(`Item ${n + 1}: please choose the department.`);
    if (i.serviceId && owners.get(i.serviceId) !== deptCode) throw new UserFacingError(`Item ${n + 1}: that service does not belong to the department chosen.`);
    const description = clean(i.description) ?? "";
    if (description.length > 500) throw new UserFacingError(`Item ${n + 1}: please keep the description under 500 characters.`);
    const quantity = clean(i.quantity);
    if (quantity && quantity.length > 60) throw new UserFacingError(`Item ${n + 1}: please keep the quantity under 60 characters, e.g. “20 parts”.`);
    return { deptCode, serviceId: i.serviceId ?? null, description, quantity, sortOrder: n };
  });
}

type ItemRow = Awaited<ReturnType<typeof cleanItems>>;

async function writeItems(tx: Tx, leadId: string, items: ItemRow) {
  await tx.delete(crmLeadItems).where(eq(crmLeadItems.leadId, leadId));
  if (items.length) await tx.insert(crmLeadItems).values(items.map((i) => ({ ...i, leadId })));
}

const itemsKey = (items: { deptCode: string; serviceId: number | null; description: string; quantity: string | null }[]) =>
  JSON.stringify(items.map((i) => [i.deptCode, i.serviceId, i.description, i.quantity]));

/** The words for the customer type "Other": needed when the full form chooses it, and dropped when it is not chosen. */
async function otherTypeFor(tx: Tx, typeIds: string[] | null | undefined, input: LeadInput, prev?: { words: string | null; had: boolean }): Promise<string | null> {
  if (!typeIds) return prev?.words ?? null;
  const names = typeIds.length ? await tx.select({ name: crmCustomerTypes.name }).from(crmCustomerTypes).where(inArray(crmCustomerTypes.id, typeIds)) : [];
  if (!names.some((t) => isOtherName(t.name))) return null;
  const given = input.customerTypeOther === undefined ? (prev?.words ?? null) : clean(input.customerTypeOther);
  // An enquiry that had "Other" before this was asked can still be edited as it is.
  const older = !!prev?.had && !prev.words;
  if (input.strict && !older && (given?.length ?? 0) < OTHER_REASON_MIN) throw new UserFacingError(OTHER_TYPE_PROBLEM);
  if (given && given.length > 200) throw new UserFacingError("Please keep what the customer is under 200 characters.");
  return given;
}

/** "Other" always needs a reason (when the full form is used). The reason belongs to "Other" only. */
async function otherReasonFor(tx: Tx, sourceId: string, input: LeadInput, prev?: { sourceId: string; reason: string | null }): Promise<string | null> {
  const [src] = await tx.select({ name: crmSources.name }).from(crmSources).where(eq(crmSources.id, sourceId));
  if (!src || !isOtherName(src.name)) return null;
  const given = input.sourceOtherReason === undefined ? (prev?.reason ?? null) : clean(input.sourceOtherReason);
  // An older "Other" enquiry saved before this rule can still be edited as it is.
  const older = !!prev && prev.sourceId === sourceId && !prev.reason;
  if (input.strict && !older && (given?.length ?? 0) < OTHER_REASON_MIN) throw new UserFacingError(OTHER_REASON_PROBLEM);
  if (given && given.length > 300) throw new UserFacingError("Please keep the reason under 300 characters.");
  return given;
}

/**
 * The company and contact person an enquiry belongs to. A picked company or contact is used as picked; otherwise the company is
 * found by its name (Pvt. Ltd. and the like ignored) or added, and likewise the contact. The company list fills itself this way.
 */
async function resolveParty(
  tx: Tx,
  input: LeadInput,
  row: { companyName: string; contactName: string; designation: string | null; phone: string | null; email: string | null; city: string | null; customerId: string | null },
  before?: { companyId: string | null; companyName: string },
  opts: PartyOpts = {},
) {
  let companyId: string | null = null;
  if (input.companyId) {
    const [c] = await tx.select({ id: crmCompanies.id }).from(crmCompanies).where(and(eq(crmCompanies.id, input.companyId), isNull(crmCompanies.deletedAt)));
    if (!c) throw new UserFacingError("That company could not be found. It may have been removed.");
    companyId = c.id;
  } else if (before?.companyId && input.companyId === undefined && companyKey(before.companyName) === companyKey(row.companyName)) {
    companyId = before.companyId;
    const [c] = await tx.select({ id: crmCompanies.id }).from(crmCompanies).where(and(eq(crmCompanies.id, companyId), isNull(crmCompanies.deletedAt)));
    if (!c) companyId = null;
  }
  if (!companyId) companyId = await ensureCompany(tx, { companyName: row.companyName, city: row.city, customerId: row.customerId }, opts);
  const contactId = await ensureContact(tx, companyId, row, opts.untrusted ? null : input.contactId || null, opts);
  let seniorContactId: string | null | undefined;
  if (input.seniorContactId !== undefined && !opts.untrusted) {
    seniorContactId = input.seniorContactId || null;
    if (seniorContactId) {
      const [s] = await tx.select({ id: crmContacts.id }).from(crmContacts).where(and(eq(crmContacts.id, seniorContactId), eq(crmContacts.companyId, companyId), isNull(crmContacts.deletedAt)));
      if (!s) throw new UserFacingError("The senior contact chosen is not at this company.");
    }
  }
  return { companyId, contactId, seniorContactId };
}

async function writeCustomerTypes(tx: Tx, leadId: string, companyId: string, typeIds: string[]) {
  await tx.delete(leadCustomerTypes).where(eq(leadCustomerTypes.leadId, leadId));
  if (typeIds.length) await tx.insert(leadCustomerTypes).values(typeIds.map((typeId) => ({ leadId, typeId })));
  // What the enquiry says about the customer is true of the company too (certificates and discounts are checked on the company).
  await addCompanyTypes(tx, companyId, typeIds);
}

/** The source used when none is given (quick add): "Other", else the first one in the list. */
async function defaultSourceId(tx: Tx): Promise<string> {
  const rows = await tx.select({ id: crmSources.id, name: crmSources.name }).from(crmSources).where(eq(crmSources.isActive, true)).orderBy(asc(crmSources.sortOrder));
  const pick = rows.find((r) => r.name.toLowerCase() === "other") ?? rows[0];
  if (!pick) throw new UserFacingError("Please add an enquiry source in Settings > CRM lists first.");
  return pick.id;
}

// ---- create ----------------------------------------------------------------------------

/** What the website's enquiry form adds to an enquiry (saved with it, shown on the enquiry page). */
export interface WebsiteExtras {
  websiteRef?: string | null;
  websiteTopic?: string | null;
  websiteDetails?: Record<string, string | boolean> | null;
  consentAt?: Date | null;
  cameFrom?: string | null;
  /** Already-stored files (website attachments) to attach. */
  files?: { fileId: string; label: string }[];
}

/**
 * `untrusted` is for the website and for imports: what they bring never changes a contact or company that already exists (a new contact
 * is added instead, marked "possible match" when it looks like an existing one; see ensureContact).
 */
export async function createLead(db: DB | Tx, input: LeadInput, opts: { createdAt?: Date; createdMessage?: string; createdBy?: string; website?: WebsiteExtras; untrusted?: boolean } = {}) {
  return db.transaction(async (tx) => {
    const { row, deptCodes, serviceIds, tagIds, items, customerTypeIds, enquiryDate } = await cleanInput(tx, input);
    const stages = await stagesInOrder(tx);
    const stage = input.stageId ? stages.find((s) => s.id === input.stageId) : stages.find((s) => s.type === "OPEN");
    if (!stage) throw new UserFacingError("That stage could not be found. Please refresh the page.");
    if (stage.type === "LOST") throw new UserFacingError("A new enquiry can't start as Lost. Add it, then mark it as lost with a reason.");
    let sourceId = input.sourceId || null;
    if (sourceId) {
      const [src] = await tx.select({ id: crmSources.id }).from(crmSources).where(eq(crmSources.id, sourceId));
      if (!src) throw new UserFacingError("That source could not be found.");
    } else sourceId = await defaultSourceId(tx);
    const sourceOtherReason = await otherReasonFor(tx, sourceId, input);
    const customerTypeOther = await otherTypeFor(tx, customerTypeIds, input);

    const [set] = await tx.select({ prefix: settings.leadPrefix }).from(settings).where(eq(settings.id, 1));
    const createdAt = opts.createdAt ?? new Date();
    const fy = financialYear(new Date(`${todayInIndia(createdAt)}T00:00:00`));
    const seq = await nextLeadSeq(tx, fy);
    const leadNo = formatQuoteNo(set?.prefix ?? "ACDRI/EN", fy, seq);
    const [lead] = await tx
      .insert(leads)
      .values({
        ...row,
        leadNo,
        fy,
        seq,
        sourceId,
        sourceOtherReason,
        customerTypeOther,
        enquiryDate: enquiryDate ?? todayInIndia(createdAt),
        stageId: stage.id,
        wonAt: stage.type === "WON" ? createdAt : null,
        stageChangedAt: createdAt,
        createdAt,
        updatedAt: createdAt,
        websiteRef: opts.website?.websiteRef ?? null,
        websiteTopic: opts.website?.websiteTopic ?? null,
        websiteDetails: opts.website?.websiteDetails ?? null,
        consentAt: opts.website?.consentAt ?? null,
        cameFrom: opts.website?.cameFrom ?? null,
      })
      .returning();
    const attached = opts.website?.files ?? [];
    if (attached.length) await tx.insert(leadFiles).values(attached.map((a) => ({ leadId: lead.id, fileId: a.fileId, label: a.label, addedAt: createdAt })));
    if (deptCodes.length) await tx.insert(leadDepartments).values(deptCodes.map((deptCode) => ({ leadId: lead.id, deptCode })));
    if (serviceIds.length) await tx.insert(leadServices).values(serviceIds.map((serviceId) => ({ leadId: lead.id, serviceId })));
    if (tagIds.length) await tx.insert(leadTags).values(tagIds.map((tagId) => ({ leadId: lead.id, tagId })));
    const party = await resolveParty(tx, input, row, undefined, { untrusted: opts.untrusted });
    await tx
      .update(leads)
      .set({ companyId: party.companyId, contactId: party.contactId, ...(party.seniorContactId !== undefined ? { seniorContactId: party.seniorContactId } : {}) })
      .where(eq(leads.id, lead.id));
    // Starting past Contacted: its questions, checked and recorded as a move into that stage would.
    const patch: Partial<typeof leads.$inferInsert> = {};
    const asked =
      input.start && startWithOfStage(stage.key) !== "NORMAL"
        ? await applyAsks(tx, { ...lead, companyId: party.companyId, contactId: party.contactId }, { ...stage, asks: [...START_ASKS, ...stage.asks] }, input.start, patch)
        : [];
    if (Object.keys(patch).length) await tx.update(leads).set(patch).where(eq(leads.id, lead.id));
    if (items) await writeItems(tx, lead.id, items);
    if (customerTypeIds && !opts.untrusted) await writeCustomerTypes(tx, lead.id, party.companyId, customerTypeIds);
    else if (customerTypeIds) await tx.insert(leadCustomerTypes).values(customerTypeIds.map((typeId) => ({ leadId: lead.id, typeId })));
    await tagCompanyByHistory(tx, party.companyId);
    await tx.insert(leadEvents).values({ leadId: lead.id, type: "CREATED", message: opts.createdMessage ?? `Enquiry created in ${stage.name}`, createdBy: opts.createdBy ?? (await actorName()), createdAt });
    await reportActivity(tx, { area: "CRM", action: "created", summary: opts.createdMessage ?? `Enquiry created in ${stage.name}`, entityType: "lead", entityId: lead.id });
    for (const [t, m] of asked) await logLeadEvent(tx, lead.id, t, m);
    return { ...lead, ...patch, companyId: party.companyId, contactId: party.contactId };
  });
}

// ---- move between stages -------------------------------------------------------------

export interface MoveResult {
  leadId: string;
  leadNo: string;
  companyName: string;
  customerId: string | null;
  fromType: CrmStage["type"];
  toType: CrmStage["type"];
  toName: string;
  changed: boolean;
  /** The customer's PO recorded with this move does not match the quotation: the query, in plain words. */
  poQuery?: string | null;
  /** Module 4: the enquiry is now at a step it can be quoted from, and a Test Request Form was made by this move. */
  quoteStage?: boolean;
  /** The quotation the enquiry already has, so a new one is never offered beside it (Issue #134). */
  quotation?: { id: string; quoteNo: string } | null;
  /** What is still missing before it can be quoted (Issue #131). */
  quoteBlock?: { message: string; link: string; linkLabel: string } | null;
  trfBuilt?: boolean;
  trfMessage?: string | null;
}

async function lockLead(tx: Tx, leadId: string) {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId)).for("update");
  if (!lead || lead.deletedAt) throw new UserFacingError("This enquiry could not be found. It may have been deleted.");
  return lead;
}

/** What the person answered when a stage asks something (Settings > CRM > Stages: "asks"). */
/** The customer's PO as typed: its amount is compared with the quotation (db/po-check.ts). */
export interface PoInput {
  number: string;
  date: string;
  /** Rupees as typed. */
  amount: string;
  /** The PO itself, uploaded with the drag-and-drop box. */
  fileId?: string | null;
}

export interface MoveOpts {
  lostReasonId?: string | null;
  lostNote?: string | null;
  message?: string;
  /** GST details of the company. */
  gst?: { registered: boolean; gstin?: string | null; stateCode?: string | null };
  /** What is still pending from the customer for the project. */
  pending?: string | null;
  /** How the customer confirmed: PO, email or advance payment, with a narration. */
  confirmation?: { kind: string; note: string; po?: PoInput | null };
  /** The full screens: "Other" as the lost reason needs a note. */
  requireOtherNote?: boolean;
}

/** The stage asks something that has not been answered yet. The screens catch this and show the right questions. */
export class NeedsAnswers extends UserFacingError {
  constructor(
    readonly needs: StageAsk[],
    message: string,
    readonly prefill: AsksPrefill,
  ) {
    super(message);
  }
}

const ASK_WORDS: Record<StageAsk, string> = { gst: "the GST details", pending: "what is still pending from the customer", nda: "the NDA", confirmation: "how the customer confirmed" };

/** Checks and records the answers a stage asks for. Throws NeedsAnswers when something is still missing. Returns history lines. */
async function applyAsks(tx: Tx, lead: typeof leads.$inferSelect, to: CrmStage, opts: MoveOpts, patch: Partial<typeof leads.$inferInsert>): Promise<[string, string][]> {
  const asks = cleanAsks(to.asks).filter((a) => BLOCKING_ASKS.includes(a));
  if (!asks.length || to.type === "LOST") return [];
  const lines: [string, string][] = [];
  const needs: StageAsk[] = [];
  let prefill: AsksPrefill = { gstRegistered: null, gstin: null, stateCode: null, outsideIndia: false, pending: lead.pendingDetails ?? null };

  if (asks.includes("gst")) {
    let companyId = lead.companyId;
    if (!companyId) {
      companyId = (await ensureCompanyAndContact(tx, { companyName: lead.companyName, contactName: lead.contactName, designation: lead.designation, phone: lead.phone, email: lead.email, city: lead.city, customerId: lead.customerId })).companyId;
      patch.companyId = companyId;
    }
    const [company] = await tx.select().from(crmCompanies).where(eq(crmCompanies.id, companyId));
    const place = customerPlace({ stateCode: company?.stateCode, gstin: company?.gstin, country: company?.country });
    prefill = { ...prefill, gstRegistered: company?.gstRegistered ?? null, gstin: company?.gstin ?? null, stateCode: place.stateCode, outsideIndia: place.outsideIndia };
    const stateKnown = place.outsideIndia || !!place.stateCode;
    if (opts.gst) {
      // Without a GST number nothing says which state the customer is in, and a quotation cannot split the GST without it (Issue #130).
      if (!opts.gst.registered && !clean(opts.gst.stateCode) && !stateKnown) throw new NeedsAnswers(["gst"], STATE_NEEDED, prefill);
      await setCompanyGst(tx, companyId, opts.gst);
      const state = stateByCode(clean(opts.gst.stateCode) ?? place.stateCode)?.name;
      lines.push(["FIELD", opts.gst.registered ? `GST details noted: ${opts.gst.gstin?.trim().toUpperCase()}` : `GST details noted: not registered under GST${state ? `, ${state}` : ""}`]);
    } else if (!company || company.gstRegistered === null || (company.gstRegistered && !company.gstin) || !stateKnown) needs.push("gst");
  }
  if (asks.includes("pending")) {
    const given = clean(opts.pending);
    if (given) {
      if (given.length > 2000) throw new UserFacingError("Please keep the pending details under 2,000 characters.");
      patch.pendingDetails = given;
      lines.push(["FIELD", `Pending project details noted: ${given}`]);
    } else if (!clean(lead.pendingDetails)) needs.push("pending");
  }
  if (asks.includes("confirmation")) {
    const c = opts.confirmation;
    if (c) {
      if (!isConfirmationKind(c.kind)) throw new UserFacingError("Please choose how the customer confirmed: PO, email or advance payment.");
      const note = clean(c.note);
      if (!note || note.length < CONFIRMATION_NOTE_MIN) throw new UserFacingError(`Please write a few words about the confirmation (at least ${CONFIRMATION_NOTE_MIN} letters), e.g. the PO number and date.`);
      if (note.length > 1000) throw new UserFacingError("Please keep the confirmation note under 1,000 characters.");
      Object.assign(patch, { confirmationKind: c.kind, confirmationNote: note, confirmedAt: new Date() });
      lines.push(["CONFIRMED", `Order confirmed: ${CONFIRMATION_KINDS[c.kind]}. ${note}`]);
      if (c.kind === "PO" && c.po) {
        const number = clean(c.po.number);
        const amountPaise = parseRupeesStrict(c.po.amount);
        if (!number || number.length > 60) throw new UserFacingError("Please enter the PO number (up to 60 characters).");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(c.po.date) || Number.isNaN(Date.parse(c.po.date)) || new Date(c.po.date).toISOString().slice(0, 10) !== c.po.date) throw new UserFacingError("Please choose the date on the PO.");
        if (c.po.date > todayInIndia()) throw new UserFacingError("The PO date can't be in the future.");
        if (!amountPaise) throw new UserFacingError("Please enter the PO amount in rupees, for example 85000 or 85,000.50.");
        const { poQueryOf } = await import("./po-check");
        const poQuery = await poQueryOf(tx, lead.id, { number, amountPaise });
        const { currentActor } = await import("../lib/auth/actor");
        const { checkPoFile } = await import("./po-check");
        Object.assign(patch, { poFileId: await checkPoFile(tx, c.po.fileId), poRecordedBy: (await currentActor())?.userId ?? null });
        Object.assign(patch, { poNumber: number, poDate: c.po.date, poAmount: (amountPaise / 100).toFixed(2), poQuery, poQuerySettledAt: null, poQueryNote: null });
      }
    } else if (!lead.confirmedAt) needs.push("confirmation");
  }
  if (needs.length) {
    const words = needs.map((n) => ASK_WORDS[n]);
    throw new NeedsAnswers(needs, `Before moving to ${to.name}, please add ${words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]}.`, prefill);
  }
  return lines;
}

/**
 * Moves an enquiry to another stage.
 * - To Lost: a lost reason is required.
 * - To Won: records when it was won.
 * - From Won/Lost to an open stage: reopens it.
 * - A stage that asks something (GST, pending details, how the customer confirmed) needs it answered first.
 */
export async function moveLead(db: DB | Tx, leadId: string, toStageId: string, opts: MoveOpts = {}): Promise<MoveResult> {
  return db.transaction(async (tx) => {
    const lead = await lockLead(tx, leadId);
    const stages = await stagesInOrder(tx);
    const from = stages.find((s) => s.id === lead.stageId)!;
    const to = stages.find((s) => s.id === toStageId);
    if (!to) throw new UserFacingError("That stage no longer exists. Please refresh the page.");
    const base = { leadId, leadNo: lead.leadNo, companyName: lead.companyName, customerId: lead.customerId, fromType: from.type, toType: to.type, toName: to.name };
    if (from.id === to.id) return { ...base, changed: false };

    const now = new Date();
    const patch: Partial<typeof leads.$inferInsert> = { stageId: to.id, stageChangedAt: now };
    let type = "STAGE";
    let message = opts.message ?? `Moved from ${from.name} to ${to.name}`;
    const data: Record<string, unknown> = { from: from.name, to: to.name };

    if (to.type === "LOST") {
      if (!opts.lostReasonId) throw new UserFacingError("Please choose why the enquiry was lost.");
      const [reason] = await tx.select().from(crmLostReasons).where(eq(crmLostReasons.id, opts.lostReasonId));
      if (!reason) throw new UserFacingError("That lost reason could not be found. Please choose another.");
      fits(opts.lostNote, "lostNote");
      const note = clean(opts.lostNote);
      if (opts.requireOtherNote && isOtherName(reason.name) && (note?.length ?? 0) < OTHER_REASON_MIN) throw new UserFacingError("You chose “Other”. Please write why the enquiry was lost, in a few words.");
      Object.assign(patch, { lostReasonId: reason.id, lostNote: note, lostAt: now, wonAt: null });
      type = "LOST";
      message = opts.message ?? `Marked as lost: ${reason.name}${note ? `. ${note}` : ""}`;
      data.reason = reason.name;
    } else if (to.type === "WON") {
      Object.assign(patch, { wonAt: now, lostAt: null, lostReasonId: null, lostNote: null });
      type = "WON";
      message = opts.message ?? `Marked as won (moved from ${from.name})`;
    } else if (from.type !== "OPEN") {
      Object.assign(patch, { wonAt: null, lostAt: null, lostReasonId: null, lostNote: null });
      type = "REOPENED";
      message = opts.message ?? `Reopened: moved from ${from.name} to ${to.name}`;
    }
    const asked = await applyAsks(tx, lead, to, opts, patch);
    // Won, and the company already is a finished customer: linked, so nobody is asked to make it one again (Issue #128).
    if (to.type === "WON" && !lead.customerId && (patch.companyId ?? lead.companyId)) {
      const known = await customerOfCompany(tx, (patch.companyId ?? lead.companyId)!);
      if (known?.status === "ACTIVE") {
        patch.customerId = base.customerId = known.id;
        asked.push(["CONVERTED", `Linked to customer: ${known.companyName}`]);
      }
    }
    await tx.update(leads).set(patch).where(eq(leads.id, leadId));
    for (const [t, m] of asked) await logLeadEvent(tx, leadId, t, m);
    await logLeadEvent(tx, leadId, type, message, data);
    if (patch.poQuery) {
      const [{ tellPoQuery }, { currentActor }] = await Promise.all([import("./po-check"), import("../lib/auth/actor")]);
      await tellPoQuery(tx, lead, patch.poQuery, (await currentActor())?.userId ?? null);
    }
    // The customer's confirmation was just recorded: the project opens by itself (Module 5), unless Projects is switched off in Settings >
    // Modules (then nothing is made in a module that is off). It never stops the move: if it can't open (no project steps set up yet,
    // say), the "Open project" button on the enquiry does it later.
    if (patch.confirmedAt && (await moduleIsOn(tx, "projects"))) {
      try {
        const { openProject } = await import("./project-writer");
        const { currentActor } = await import("../lib/auth/actor");
        await openProject(tx, leadId, (await currentActor())?.userId ?? null);
      } catch {
        /* the enquiry moved; the project can be opened from its page */
      }
    }
    return { ...base, changed: true, poQuery: patch.poQuery ?? null };
  });
}

// ---- small edits ------------------------------------------------------------------------

export async function setLeadPriority(db: DB, leadId: string, priority: number) {
  if (!Number.isInteger(priority) || priority < 0 || priority > 3) throw new UserFacingError("Priority must be 0 to 3 stars.");
  const r = await db.update(leads).set({ priority }).where(and(eq(leads.id, leadId), isNull(leads.deletedAt))).returning({ id: leads.id });
  if (!r.length) throw new UserFacingError("This enquiry could not be found.");
}

// ---- bulk actions (list view) ------------------------------------------------------------

async function liveLeads(tx: Tx, leadIds: string[]) {
  if (!leadIds.length) throw new UserFacingError("Please tick at least one enquiry.");
  const rows = await tx.select().from(leads).where(and(sql`${leads.id} = ${ids(leadIds)}`, isNull(leads.deletedAt))).for("update");
  if (rows.length !== new Set(leadIds).size) throw new UserFacingError("Some of these enquiries could not be found. Please refresh the page.");
  return rows;
}

export async function bulkMove(db: DB, leadIds: string[], toStageId: string, opts: Pick<MoveOpts, "lostReasonId" | "lostNote" | "requireOtherNote"> = {}) {
  return db.transaction(async (tx) => {
    await liveLeads(tx, leadIds);
    let moved = 0;
    for (const id of leadIds) if ((await moveLead(tx, id, toStageId, opts)).changed) moved++;
    return { moved };
  });
}

export async function bulkAddTag(db: DB, leadIds: string[], tagId: string) {
  return db.transaction(async (tx) => {
    await liveLeads(tx, leadIds);
    const [tag] = await tx.select().from(crmTags).where(eq(crmTags.id, tagId));
    if (!tag) throw new UserFacingError("That tag could not be found.");
    const added = await tx
      .insert(leadTags)
      .values(leadIds.map((leadId) => ({ leadId, tagId })))
      .onConflictDoNothing()
      .returning({ leadId: leadTags.leadId });
    for (const a of added) await logLeadEvent(tx, a.leadId, "FIELD", `Tag added: ${tag.name}`, { field: "tags", added: tag.name });
    return { added: added.length };
  });
}

/** Soft delete: the enquiry disappears from the board and lists, and can be restored (Undo). */
export async function deleteLeads(db: DB, leadIds: string[]) {
  return db.transaction(async (tx) => {
    const rows = await liveLeads(tx, leadIds);
    await tx.update(leads).set({ deletedAt: new Date() }).where(sql`${leads.id} = ${ids(leadIds)}`);
    for (const l of rows) await logLeadEvent(tx, l.id, "DELETED", "Enquiry deleted");
    return { deleted: rows.length };
  });
}

export async function restoreLeads(db: DB, leadIds: string[]) {
  return db.transaction(async (tx) => {
    const r = await tx
      .update(leads)
      .set({ deletedAt: null })
      .where(and(sql`${leads.id} = ${ids(leadIds)}`, sql`${leads.deletedAt} is not null`))
      .returning({ id: leads.id });
    for (const l of r) await logLeadEvent(tx, l.id, "RESTORED", "Enquiry restored (delete undone)");
    return { restored: r.length };
  });
}

// ---- edit ------------------------------------------------------------------------------------

const FIELD_LABELS: Record<string, string> = {
  title: "title",
  companyName: "company",
  contactName: "contact person",
  designation: "designation",
  phone: "mobile",
  email: "email",
  city: "city",
  category: "company category",
  isMcciaMember: "MCCIA member",
  mcciaMembershipId: "membership ID",
  notes: "notes",
  expectedCloseDate: "expected close date",
  customerId: "linked customer",
};

/** Fields that are not columns of the form's row, so they are compared on their own (see updateLead). */
const EXTRA_LABELS: Record<string, string> = {
  enquiryDate: "enquiry date",
  sourceOtherReason: "reason for source “Other”",
  items: "items",
  customerTypes: "customer types",
  customerTypeOther: "customer type “Other”",
};

const rupees = (p: number | null) => (p == null ? "not set" : formatINRShort(p));

/**
 * Saves the full enquiry form. Value, assignee, priority and source changes get their own
 * history line; other edits are listed together. A stage change follows the usual rules
 * (Lost needs "Mark as lost", so the reason is recorded).
 */
export async function updateLead(db: DB, leadId: string, input: LeadInput) {
  return db.transaction(async (tx) => {
    const before = await lockLead(tx, leadId);
    const [{ hadDepartments }] = await tx.select({ hadDepartments: sql<boolean>`count(*) > 0` }).from(leadDepartments).where(eq(leadDepartments.leadId, leadId));
    const { row, deptCodes, serviceIds, tagIds, items, customerTypeIds, enquiryDate } = await cleanInput(tx, input, { phone: before.phone, email: before.email, hadDepartments });
    let sourceId = before.sourceId;
    if (input.sourceId && input.sourceId !== before.sourceId) {
      const [src] = await tx.select({ id: crmSources.id }).from(crmSources).where(eq(crmSources.id, input.sourceId));
      if (!src) throw new UserFacingError("That source could not be found.");
      sourceId = src.id;
    }
    const sourceOtherReason = await otherReasonFor(tx, sourceId, input, { sourceId: before.sourceId, reason: before.sourceOtherReason });
    const oldTypes = await tx.select({ v: leadCustomerTypes.typeId, name: crmCustomerTypes.name }).from(leadCustomerTypes).innerJoin(crmCustomerTypes, eq(crmCustomerTypes.id, leadCustomerTypes.typeId)).where(eq(leadCustomerTypes.leadId, leadId));
    const customerTypeOther = await otherTypeFor(tx, customerTypeIds, input, { words: before.customerTypeOther, had: oldTypes.some((t) => isOtherName(t.name)) });
    const stages = await stagesInOrder(tx);
    const target = input.stageId ? stages.find((s) => s.id === input.stageId) : undefined;
    if (input.stageId && !target) throw new UserFacingError("That stage no longer exists. Please refresh the page.");
    if (target && target.id !== before.stageId && target.type === "LOST") throw new UserFacingError("To mark it as lost, use “Mark as lost”, so the reason is recorded.");

    const names = new Map((await tx.select({ id: teamMembers.id, name: teamMembers.name }).from(teamMembers)).map((m) => [m.id, m.name]));
    const sourceNames = new Map((await tx.select({ id: crmSources.id, name: crmSources.name }).from(crmSources)).map((m) => [m.id, m.name]));
    const lines: [string, string, Record<string, unknown>][] = [];
    if (row.expectedValue !== before.expectedValue)
      lines.push(["FIELD", `Expected value changed from ${rupees(before.expectedValue)} to ${rupees(row.expectedValue)}`, { field: "expectedValue", from: before.expectedValue, to: row.expectedValue }]);
    if (row.assignedTo !== before.assignedTo) {
      const a = before.assignedTo ? (names.get(before.assignedTo) ?? "someone") : "nobody";
      const b = row.assignedTo ? (names.get(row.assignedTo) ?? "someone") : "nobody";
      lines.push(["FIELD", `Assigned to changed from ${a} to ${b}`, { field: "assignedTo", from: a, to: b }]);
    }
    if (row.priority !== before.priority) lines.push(["FIELD", `Priority changed from ${before.priority} to ${row.priority} ${row.priority === 1 ? "star" : "stars"}`, { field: "priority" }]);
    if (sourceId !== before.sourceId) lines.push(["FIELD", `Source changed from ${sourceNames.get(before.sourceId)} to ${sourceNames.get(sourceId)}`, { field: "source" }]);
    const other = Object.keys(FIELD_LABELS).filter((k) => (row as Record<string, unknown>)[k] !== (before as Record<string, unknown>)[k]);

    const [oldDepts, oldSvcs, oldTags] = await Promise.all([
      tx.select({ v: leadDepartments.deptCode }).from(leadDepartments).where(eq(leadDepartments.leadId, leadId)),
      tx.select({ v: leadServices.serviceId }).from(leadServices).where(eq(leadServices.leadId, leadId)),
      tx.select({ v: leadTags.tagId }).from(leadTags).where(eq(leadTags.leadId, leadId)),
    ]);
    if (enquiryDate && enquiryDate !== before.enquiryDate) other.push("enquiryDate");
    if (sourceOtherReason !== before.sourceOtherReason && sourceId === before.sourceId) other.push("sourceOtherReason");
    if (customerTypeOther !== before.customerTypeOther) other.push("customerTypeOther");
    if (items) {
      const oldItems = await tx.select().from(crmLeadItems).where(eq(crmLeadItems.leadId, leadId)).orderBy(asc(crmLeadItems.sortOrder));
      if (itemsKey(oldItems) !== itemsKey(items)) other.push("items");
    }
    if (customerTypeIds) {
      if (oldTypes.length !== customerTypeIds.length || !oldTypes.every((t) => customerTypeIds.includes(t.v))) other.push("customerTypes");
    }
    const same = (a: (string | number)[], b: (string | number)[]) => a.length === b.length && a.every((x) => b.includes(x));
    if (!same(oldDepts.map((d) => d.v), deptCodes)) other.push("departments");
    if (!same(oldSvcs.map((d) => d.v), serviceIds)) other.push("services");
    if (!same(oldTags.map((d) => d.v), tagIds)) other.push("tags");
    if (other.length) lines.push(["EDITED", `Details edited: ${other.map((k) => FIELD_LABELS[k] ?? EXTRA_LABELS[k] ?? k).join(", ")}`, { fields: other }]);

    const party = await resolveParty(tx, input, row, { companyId: before.companyId, companyName: before.companyName });
    await tx
      .update(leads)
      .set({
        ...row,
        sourceId,
        sourceOtherReason,
        customerTypeOther,
        ...(enquiryDate ? { enquiryDate } : {}),
        companyId: party.companyId,
        contactId: party.contactId,
        ...(party.seniorContactId !== undefined ? { seniorContactId: party.seniorContactId } : {}),
      })
      .where(eq(leads.id, leadId));
    if (items) await writeItems(tx, leadId, items);
    if (customerTypeIds) await writeCustomerTypes(tx, leadId, party.companyId, customerTypeIds);
    await tagCompanyByHistory(tx, party.companyId);
    await tx.delete(leadDepartments).where(eq(leadDepartments.leadId, leadId));
    await tx.delete(leadServices).where(eq(leadServices.leadId, leadId));
    await tx.delete(leadTags).where(eq(leadTags.leadId, leadId));
    if (deptCodes.length) await tx.insert(leadDepartments).values(deptCodes.map((deptCode) => ({ leadId, deptCode })));
    if (serviceIds.length) await tx.insert(leadServices).values(serviceIds.map((serviceId) => ({ leadId, serviceId })));
    if (tagIds.length) await tx.insert(leadTags).values(tagIds.map((tagId) => ({ leadId, tagId })));
    for (const [type, message, data] of lines) await logLeadEvent(tx, leadId, type, message, data);

    let moved: MoveResult | null = null;
    if (target && target.id !== before.stageId) moved = await moveLead(tx, leadId, target.id);
    return { changed: lines.length > 0 || !!moved?.changed, moved };
  });
}

// ---- notes and contact clicks ------------------------------------------------------------

export async function addLeadNote(db: DB, leadId: string, note: string) {
  const text = note.trim();
  if (text.length < 2) throw new UserFacingError("Please write the note first.");
  if (text.length > 3000) throw new UserFacingError("Please keep the note under 3,000 characters.");
  return db.transaction(async (tx) => {
    await lockLead(tx, leadId);
    await logLeadEvent(tx, leadId, "NOTE", text);
  });
}

export const CONTACT_KINDS = { CALL: "Call", WHATSAPP: "WhatsApp", EMAIL: "Email" } as const;
export type ContactKind = keyof typeof CONTACT_KINDS;

export async function logLeadContact(db: DB, leadId: string, kind: ContactKind) {
  return db.transaction(async (tx) => {
    const lead = await lockLead(tx, leadId);
    const to = kind === "EMAIL" ? lead.email : lead.phone ? `+91 ${lead.phone}` : null;
    await logLeadEvent(tx, leadId, `CONTACT_${kind}`, `${CONTACT_KINDS[kind]} opened by ${await actorName()}${to ? ` (${to})` : ""}`, { kind });
  });
}

// ---- duplicate check -----------------------------------------------------------------------

export { companyKey };

export type MatchOn = "mobile" | "email" | "company name";
export interface Duplicates {
  customers: { id: string; companyName: string; matchedOn: MatchOn[] }[];
  leads: { id: string; leadNo: string; title: string; companyName: string; matchedOn: MatchOn[] }[];
}

/**
 * Finds customers and enquiries with the same mobile, email or company name.
 * It never blocks saving; the form only shows a note.
 */
export async function findDuplicates(
  db: DB | Tx,
  q: { phone?: string | null; email?: string | null; companyName?: string | null; excludeLeadId?: string | null; excludeCustomerId?: string | null },
): Promise<Duplicates> {
  const phone = normalizeMobile(q.phone);
  const email = q.email?.trim().toLowerCase() || null;
  const company = companyKey(q.companyName);
  const out: Duplicates = { customers: [], leads: [] };
  if (!phone && !email && company.length < 3) return out;
  const match = (p: string | null, e: string | null, c: string) => {
    const on: MatchOn[] = [];
    if (phone && normalizeMobile(p) === phone) on.push("mobile");
    if (email && e?.trim().toLowerCase() === email) on.push("email");
    if (company.length >= 3 && companyKey(c) === company) on.push("company name");
    return on;
  };
  const custRows = await db
    .select({ id: customers.id, companyName: customers.companyName, phone: customers.pocPhone, email: customers.pocEmail })
    .from(customers)
    .where(isNull(customers.deletedAt));
  for (const c of custRows) {
    if (c.id === q.excludeCustomerId) continue;
    const on = match(c.phone, c.email, c.companyName);
    if (on.length) out.customers.push({ id: c.id, companyName: c.companyName, matchedOn: on });
  }
  const leadRows = await db
    .select({ id: leads.id, leadNo: leads.leadNo, title: leads.title, companyName: leads.companyName, phone: leads.phone, email: leads.email })
    .from(leads)
    .where(isNull(leads.deletedAt))
    .orderBy(desc(leads.createdAt));
  for (const l of leadRows) {
    if (l.id === q.excludeLeadId) continue;
    const on = match(l.phone, l.email, l.companyName);
    if (on.length) out.leads.push({ id: l.id, leadNo: l.leadNo, title: l.title, companyName: l.companyName, matchedOn: on });
  }
  out.leads = out.leads.slice(0, 5);
  out.customers = out.customers.slice(0, 5);
  return out;
}

// ---- import -----------------------------------------------------------------------------------

/**
 * Imports checked rows in one transaction: either all of them are saved, or none
 * (so a problem half-way never leaves a partial import).
 */
export async function importLeads(db: DB, rows: { rowNo: number; input: LeadInput }[], fileName: string) {
  return db.transaction(async (tx) => {
    const made: { rowNo: number; leadNo: string }[] = [];
    for (const r of rows) {
      const stages = await stagesInOrder(tx);
      const stage = stages.find((s) => s.id === r.input.stageId);
      const lead = await createLead(tx, r.input, { createdMessage: `Enquiry imported from Excel into ${stage?.name ?? "the board"} (${fileName}, row ${r.rowNo})`, untrusted: true });
      made.push({ rowNo: r.rowNo, leadNo: lead.leadNo });
    }
    return made;
  });
}
