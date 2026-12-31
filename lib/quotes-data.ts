/**
 * Read-only queries for the Quotations module (Module 4): the builder, the quotation page, the customer history pop-up, the rate lists,
 * the Test Request Form outbox and Settings > Quotations. Every function checks who is signed in first (need), because hiding a button
 * is never enough. Prices: everyone who can see quotations sees prices (all 13 levels hold the price views).
 */
import "server-only";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { customerTotals, type CustomerTotals } from "@/db/customer-totals";
import { mayAsk } from "@/db/flow-writer";
import { loadDirectory } from "@/db/org-writer";
import { SIGNOFF_DEFAULTS } from "@/db/quote-acdri-writer";
import { approverSigns, MAKER_TOKEN, signoffMode, type SignoffMode } from "@/lib/quotes/sign-lines";
import { partsOfLead, type FeasibilityPart } from "@/db/crm-outsource-writer";
import { approvedPcsOfLead, type ApprovedPcs } from "@/db/quote-pcs-read";
import { rateKindForQuotation } from "@/db/quote-rate-kind";
import { readWitnessSettings, trfSaysWitnessed } from "@/db/quote-witness";
import { pctText, type WitnessBase } from "@/lib/quotes/witness";
import {
  invoiceFacilityCodes,
  activityLog,
  appUsers,
  companyIssues,
  crmCertificates,
  crmCompanies,
  crmContactEmails,
  crmContactPhones,
  crmContacts,
  crmLeadEmails,
  crmPaymentTerms,
  crmStages,
  departments,
  files,
  flowRequests,
  flowSteps,
  leadDepartments,
  leads,
  crmLeadItems,
  quotations,
  quoteDeptSettings,
  quoteDiscountKinds,
  quoteFacilities,
  quoteNegotiations,
  quoteRateContracts,
  quoteRates,
  quoteRevisions,
  quoteSignoffs,
  services,
  settings,
  trfForms,
  trfOutbox,
  type QuoteContent,
} from "@/db/schema";
import { can } from "@/lib/auth/can";
import { need } from "@/lib/auth/guard";
import { moduleOn } from "@/lib/module-switches";
import { toPaise } from "@/lib/pricing";
import { customerPlace, effectiveTaxRate } from "@/lib/quotes/tax";
import { DISCOUNT_KINDS, type RateRow } from "@/lib/quotes/rates";
import { buildSheet, type SheetModel, type SheetOrg, type SheetSign } from "@/lib/quotes/sheet";
import { resolveApprovers } from "@/lib/org/approval-table";
import { QUOTE_STAGE_KEYS } from "@/db/quote-acdri-writer";
import { quoteBlockOf, type QuoteBlock } from "@/db/quote-gate";
import { signatureDataUrl } from "@/lib/quotes/signature";
import { counterChoiceProblem } from "@/lib/quotes/number";
import { facilityGaps, type FacilityGap } from "@/lib/quotes/facility-gaps";
import { todayInIndia } from "@/lib/tickets";

const isUuid = (v: string | null | undefined): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// ---- Settings > Quotations -------------------------------------------------------------------------------------------------------

export interface QuoteSettingsData {
  numberPattern: string;
  numberPrefix: string;
  /** "" = not chosen yet. */
  counterScope: string;
  counterReset: string;
  isoLine: string;
  letterhead: string;
  website: string;
  registeredOffice: string;
  cin: string;
  chequePayee: string;
  sacCode: string;
  taxRate: string;
  /** The standard GST rate in Settings, used when "Tax rate" is left empty. */
  standardGstPct: string;
  leadTimeDays: string;
  maxDiscountPct: string;
  defaultTerms: string;
  trfReminderDays: string;
  trfTerms: string;
  /** The witness charge (Issue #112): its percentage ("" = none set) and what it is taken on; `canChange` is only for a person who holds quotes.witness (an Admin). */
  witness: { pct: string; base: WitnessBase; canChange: boolean };
  validityDays: number;
  orgName: string;
  discountKinds: { key: string; label: string; pct: string }[];
  signoffMode: SignoffMode;
  signoffs: { position: number; label: string; token: string; signatureFileId: string | null; holders: string }[];
  depts: { code: string; name: string; terms: string; trfIntro: string; trfExtraQuestions: string; facilities: { id: string; name: string; rate: string; rateMsme: string; unitCode: string; active: boolean }[] }[];
  /**
   * "Facilities to complete" (read only): the facilities in use with no MSME rate and with no unit, with the Rate Card line as a suggestion where
   * exactly one line has the same department and name. Part of this loader, so only a person who may change the quotation settings gets it.
   */
  gaps: { noMsme: (FacilityGap & { deptName: string })[]; noUnit: (FacilityGap & { deptName: string })[] };
}

const s = (v: string | number | null | undefined) => (v == null ? "" : String(v));

export async function getQuoteSettings(): Promise<QuoteSettingsData> {
  await connection();
  const me = await need("settings.edit");
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  const witness = await readWitnessSettings(db);
  const kinds = await db.select().from(quoteDiscountKinds).orderBy(asc(quoteDiscountKinds.sortOrder));
  const signs = await db.select().from(quoteSignoffs).orderBy(asc(quoteSignoffs.position));
  const depts = await db.select().from(departments).where(and(eq(departments.isLab, true), eq(departments.isActive, true))).orderBy(asc(departments.sortOrder));
  const ds = await db.select().from(quoteDeptSettings);
  const fac = await db.select().from(quoteFacilities).orderBy(asc(quoteFacilities.sortOrder), asc(quoteFacilities.name));
  const card = await db.select({ deptCode: services.deptCode, name: services.name, rateMsme: services.rateMsme, rateOem: services.rateOem, unitType: services.unitType }).from(services);
  const dir = await loadDirectory(db);
  const names = new Map((await db.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers)).map((u) => [u.id, u.n]));
  const signRows = signs.length ? signs : SIGNOFF_DEFAULTS.map((d) => ({ ...d, signatureFileId: null }));
  const known = new Map(kinds.map((k) => [k.key, k]));
  // The departments are listed in their own order, so the gaps are too.
  const gapsOf = facilityGaps(
    depts.flatMap((d) => fac.filter((f) => f.deptCode === d.code)).map((f) => ({ id: f.id, deptCode: f.deptCode, name: f.name, rateOemPaise: f.ratePerHour != null ? toPaise(f.ratePerHour) : null, rateMsmePaise: f.rateMsme != null ? toPaise(f.rateMsme) : null, unitCode: f.unitCode, active: f.isActive })),
    card.map((c) => ({ deptCode: c.deptCode, name: c.name, rateMsmePaise: toPaise(c.rateMsme), rateOemPaise: toPaise(c.rateOem), unitType: c.unitType })),
  );
  const deptName = new Map(depts.map((d) => [d.code, d.name]));
  const withDept = (g: FacilityGap) => ({ ...g, deptName: deptName.get(g.deptCode) ?? g.deptCode });
  return {
    numberPattern: row.quoteNumberPattern,
    numberPrefix: row.quoteNumberPrefix,
    counterScope: row.quoteCounterScope ?? "",
    counterReset: row.quoteCounterReset ?? "",
    isoLine: row.quoteIsoLine,
    letterhead: row.quoteLetterhead,
    website: row.quoteWebsite,
    registeredOffice: row.quoteRegisteredOffice,
    cin: row.quoteCin,
    chequePayee: row.quoteChequePayee,
    sacCode: row.quoteSacCode,
    taxRate: s(row.quoteTaxRate),
    standardGstPct: String(Number(row.gstPct)),
    leadTimeDays: s(row.quoteLeadTimeDays),
    maxDiscountPct: s(row.quoteMaxDiscountPct),
    defaultTerms: row.quoteDefaultTerms,
    trfReminderDays: s(row.trfReminderDays),
    trfTerms: row.trfTerms,
    witness: { pct: witness.pct == null ? "" : pctText(witness.pct), base: witness.base, canChange: can(me, "quotes.witness") },
    validityDays: row.quoteValidityDays,
    orgName: row.orgName,
    discountKinds: DISCOUNT_KINDS.map((d) => ({ key: d.key, label: known.get(d.key)?.label ?? d.label, pct: s(known.get(d.key)?.pct) })),
    signoffMode: signoffMode(row.quoteSignoffMode),
    signoffs: signRows.map((g) => ({
      position: g.position,
      label: g.label,
      token: g.token,
      signatureFileId: g.signatureFileId,
      holders: g.token === MAKER_TOKEN ? "whoever made the quotation" : resolveApprovers([g.token], {}, dir).userIds.map((id) => names.get(id) ?? "").filter(Boolean).join(", "),
    })),
    depts: depts.map((d) => ({
      code: d.code,
      name: d.name,
      terms: ds.find((x) => x.deptCode === d.code)?.terms ?? "",
      trfIntro: ds.find((x) => x.deptCode === d.code)?.trfIntro ?? "",
      trfExtraQuestions: ds.find((x) => x.deptCode === d.code)?.trfExtraQuestions ?? "",
      facilities: fac.filter((f) => f.deptCode === d.code).map((f) => ({ id: f.id, name: f.name, rate: s(f.ratePerHour), rateMsme: s(f.rateMsme), unitCode: f.unitCode ?? "", active: f.isActive })),
    })),
    gaps: { noMsme: gapsOf.noMsme.map(withDept), noUnit: gapsOf.noUnit.map(withDept) },
  };
}

// ---- The sheet (header and footer, sign-off people) ------------------------------------------------------------------------------

export async function sheetOrg(): Promise<SheetOrg> {
  const [r] = await db.select().from(settings).where(eq(settings.id, 1));
  return { isoLine: r.quoteIsoLine, orgName: r.orgName, letterhead: r.quoteLetterhead, website: r.quoteWebsite, registeredOffice: r.quoteRegisteredOffice, cin: r.quoteCin, chequePayee: r.quoteChequePayee };
}

/**
 * Created by / Checked by / Approved by, for each version of a quotation. "Actual approvers" (the default): the maker, and the people who approved
 * the request of that version. "Fixed names": the holders of the roles in Settings, with a signature picture when one was uploaded.
 */
async function sheetSigns(q: typeof quotations.$inferSelect, versions: { id: string; kind: string; no: number; requestId: string | null }[]): Promise<{ now: SheetSign[]; of: Map<string, SheetSign[]> }> {
  const quotationId = q.id;
  const [set] = await db.select({ mode: settings.quoteSignoffMode }).from(settings).where(eq(settings.id, 1));
  if (signoffMode(set?.mode) === "FIXED") {
    const signs = await fixedSigns(quotationId);
    return { now: signs, of: new Map(versions.map((v) => [v.id, signs])) };
  }
  const rows = await db.select().from(quoteSignoffs).orderBy(asc(quoteSignoffs.position));
  const lines = rows.length ? rows : SIGNOFF_DEFAULTS;
  // The first issue is approved through the quotation itself; every revision through its own request. A version never borrows another one's approval.
  const requestOf = (v: { kind: string; requestId: string | null }) => (v.kind === "ORIGINAL" ? q.approvalRequestId : v.requestId);
  const ids = [q.approvalRequestId, ...versions.map(requestOf)].filter(isUuid);
  const steps = ids.length
    ? await db
        .select({ requestId: flowSteps.requestId, stage: flowSteps.stage, action: flowSteps.action, userId: flowSteps.userId, name: appUsers.fullName })
        .from(flowSteps)
        .innerJoin(flowRequests, and(eq(flowRequests.id, flowSteps.requestId), eq(flowRequests.status, "APPROVED")))
        .innerJoin(appUsers, eq(appUsers.id, flowSteps.userId))
        .where(inArray(flowSteps.requestId, ids))
        .orderBy(asc(flowSteps.id))
    : [];
  const names = new Map(steps.map((x) => [x.userId, x.name]));
  const maker = await makerName(quotationId);
  const signsOf = (request: string | null) => approverSigns(lines, maker, request, steps, (id) => names.get(id) ?? "");
  const live = q.revisionNo > 0 ? versions.find((v) => (v.kind === "REVISION" || v.kind === "AMENDMENT") && v.no === q.revisionNo) : undefined;
  return { now: signsOf(live ? live.requestId : q.approvalRequestId), of: new Map(versions.map((v) => [v.id, signsOf(requestOf(v))])) };
}

/** Whoever made this quotation (its first "created" line in the History). */
async function makerName(quotationId: string): Promise<string> {
  const [made] = await db
    .select({ n: appUsers.fullName })
    .from(activityLog)
    .innerJoin(appUsers, eq(appUsers.id, activityLog.userId))
    .where(and(eq(activityLog.entityType, "quotation"), eq(activityLog.entityId, quotationId), eq(activityLog.action, "created")))
    .orderBy(asc(activityLog.id))
    .limit(1);
  return made?.n ?? "";
}

async function fixedSigns(quotationId: string): Promise<SheetSign[]> {
  const rows = await db.select().from(quoteSignoffs).orderBy(asc(quoteSignoffs.position));
  const list = rows.length ? rows : SIGNOFF_DEFAULTS.map((d) => ({ ...d, signatureFileId: null as string | null }));
  const dir = await loadDirectory(db);
  const names = new Map((await db.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers)).map((u) => [u.id, u.n]));
  const out: SheetSign[] = [];
  for (const g of list) {
    if (g.token === MAKER_TOKEN) {
      // Whoever made this quotation. No picture: an uploaded one belongs to one person, and the maker differs from quotation to quotation.
      out.push({ label: g.label, name: await makerName(quotationId), signature: null });
      continue;
    }
    const ids = resolveApprovers([g.token], {}, dir).userIds;
    out.push({ label: g.label, name: ids.map((id) => names.get(id) ?? "").filter(Boolean).join(" / "), signature: g.signatureFileId ? await signatureDataUrl(g.signatureFileId) : null });
  }
  return out;
}

export async function discountLabels(): Promise<Record<string, string>> {
  const kinds = await db.select().from(quoteDiscountKinds);
  return Object.fromEntries([...DISCOUNT_KINDS.map((d) => [d.key, d.label]), ...kinds.map((k) => [k.key, k.label])]);
}

// ---- The builder -----------------------------------------------------------------------------------------------------------------

export interface BuilderData {
  mode: "new" | "edit" | "revise";
  lead: { id: string; leadNo: string; title: string; stageKey: string | null; stageName: string; quotable: boolean; block: QuoteBlock | null; deptCodes: string[]; items: { deptCode: string; description: string; quantity: string | null }[]; emails: { id: string; subject: string; receivedAt: string | null }[] } | null;
  company: { id: string; name: string; addressLines: string[]; city: string | null; pincode: string | null; gstin: string | null; redFlag: boolean; redFlagReason: string | null; certificates: { kind: string; expiresOn: string | null }[] };
  contacts: { id: string; name: string; designation: string | null; phones: string[]; emails: string[] }[];
  departments: { code: string; name: string }[];
  /** `ratePaise` is the OEM rate (OEM, Tier 1, Tier 2); `rateMsmePaise` the MSME rate (Issue #113); `unitCode` the unit both are per (Issue #114), empty = per hour. */
  facilities: { deptCode: string; name: string; ratePaise: number | null; rateMsmePaise: number | null; unitCode: string; /** Its HSN / SAC code (Settings > Invoicing); "" when none is set. */ hsnSac: string }[];
  /** Which list rate this customer gets, by the enquiry's (else the company's) customer type, and why not when it cannot be told (Issue #113). */
  rateKind: { kind: "MSME" | "OEM" | null; problem: string; types: string[]; tags: string[] };
  rateRows: RateRow[];
  discountKinds: { key: string; label: string; pct: number | null; certificate: "MCCIA" | "MSME" | null }[];
  maxDiscountPct: number | null;
  paymentTerms: { id: string; name: string }[];
  /** Where the tax is split by (Issue #100): the institute's home state (Settings) and the customer's state read from the company. */
  tax: { homeStateCode: string; customerStateCode: string | null; outsideIndia: boolean };
  defaults: { sacCode: string; taxRate: string | null; leadTimeDays: number | null; validityDays: number; chequePayee: string; generalTerms: string; deptTerms: Record<string, string> };
  alertDays: number;
  /**
   * The witness charge (Issue #112): Settings' percentage (null = none set, so the box cannot be ticked) and what it is taken on, and whether the
   * enquiry's Test Request Form says the test is witnessed (the box is then ticked to begin with on a new quotation).
   */
  witness: { pct: number | null; base: WitnessBase; trfWitnessed: boolean };
  /** Outsourced work of the enquiry with an approved PCS (Purchase); empty when there is none or Purchase is switched off. */
  outsourced: ApprovedPcs[];
  /** Who does each part, when the feasibility form says "with vendor help". */
  parts: FeasibilityPart[];
  /** Why a new quotation cannot be numbered yet (the running number is not set up in Settings), or null. */
  numberingProblem: string | null;
  today: string;
  existing: { id: string; quoteNo: string; status: string; revLabel: string; content: QuoteContent } | null;
  /** For a supplementary quotation: the emails of the enquiry and a note on the PO. */
  uploadEnv: "local" | "preview" | "live";
}

/** Everything the quotation form needs: from an enquiry (new), or from a saved quotation (edit and revise). */
/** One enquiry on the "choose an enquiry" page: what a person needs to pick the right one. */
export interface QuotableEnquiry {
  id: string;
  leadNo: string;
  title: string;
  companyName: string;
  stageName: string;
  deptCodes: string[];
}

/**
 * The enquiries a quotation can be made from, as the page "Create quotation" lists them (a quotation is made from an enquiry, never from
 * nothing): the quoting steps only (QUOTE_STAGE_KEYS), not deleted, and only the ones this person may open, which is the rule the sheet
 * itself applies. `customerId`: just that customer's. Newest move first, at most 100.
 */
export async function listQuotableEnquiries(opts: { customerId?: string | null } = {}): Promise<QuotableEnquiry[]> {
  await connection();
  const me = await need("quotes.edit");
  const { leadScopeOf, leadScopeWhere } = await import("@/lib/crm/lead-scope");
  const rows = await db
    .select({ id: leads.id, leadNo: leads.leadNo, title: leads.title, companyName: leads.companyName, stageName: crmStages.name })
    .from(leads)
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .where(
      and(
        isNull(leads.deletedAt),
        inArray(crmStages.key, [...QUOTE_STAGE_KEYS]),
        opts.customerId ? eq(leads.customerId, opts.customerId) : undefined,
        leadScopeWhere(leadScopeOf(me)),
      ),
    )
    .orderBy(desc(leads.stageChangedAt))
    .limit(100);
  if (!rows.length) return [];
  const depts = await db
    .select({ leadId: leadDepartments.leadId, code: leadDepartments.deptCode })
    .from(leadDepartments)
    .where(inArray(leadDepartments.leadId, rows.map((r) => r.id)));
  return rows.map((r) => ({ ...r, deptCodes: depts.filter((d) => d.leadId === r.id).map((d) => d.code).sort() }));
}

export async function getBuilderData(opts: { leadId?: string | null; quotationId?: string | null; mode: BuilderData["mode"]; uploadEnv: BuilderData["uploadEnv"] }): Promise<BuilderData | { error: string }> {
  await connection();
  const me = await need(opts.mode === "new" ? "quotes.edit" : "quotes.edit");
  let companyId: string | null = null;
  let leadId = opts.leadId ?? null;
  let existing: BuilderData["existing"] = null;
  if (opts.quotationId) {
    if (!isUuid(opts.quotationId)) return { error: "This quotation could not be found." };
    const [q] = await db.select().from(quotations).where(and(eq(quotations.id, opts.quotationId), isNull(quotations.deletedAt)));
    if (!q || q.layout !== "ACDRI" || !q.companyId) return { error: "This quotation could not be found." };
    companyId = q.companyId;
    leadId = q.leadId;
    const { contentOfQuotation } = await import("@/db/quote-acdri-writer");
    existing = { id: q.id, quoteNo: q.quoteNo, status: q.status, revLabel: q.revLabel, content: await contentOfQuotation(db, q.id) };
  }
  let lead: BuilderData["lead"] = null;
  if (leadId) {
    if (!isUuid(leadId)) return { error: "This enquiry could not be found." };
    const { assertLeadsInScope, leadScopeOf } = await import("@/lib/crm/lead-scope");
    try {
      await assertLeadsInScope(leadScopeOf(me), [leadId]);
    } catch (e) {
      return { error: e instanceof Error ? e.message : "You can only work on enquiries of your own departments." };
    }
    const [l] = await db.select().from(leads).where(and(eq(leads.id, leadId), isNull(leads.deletedAt)));
    if (!l) return { error: "This enquiry could not be found." };
    const [stage] = await db.select().from(crmStages).where(eq(crmStages.id, l.stageId));
    companyId = companyId ?? l.companyId;
    const depts = (await db.select({ c: leadDepartments.deptCode }).from(leadDepartments).where(eq(leadDepartments.leadId, l.id))).map((d) => d.c);
    const items = await db.select().from(crmLeadItems).where(eq(crmLeadItems.leadId, l.id)).orderBy(asc(crmLeadItems.sortOrder));
    const emails = await db.select().from(crmLeadEmails).where(eq(crmLeadEmails.leadId, l.id)).orderBy(desc(crmLeadEmails.receivedAt));
    lead = {
      id: l.id,
      leadNo: l.leadNo,
      title: l.title,
      stageKey: stage?.key ?? null,
      stageName: stage?.name ?? "",
      quotable: !!stage?.key && (QUOTE_STAGE_KEYS as readonly string[]).includes(stage.key),
      // Only a new quotation asks; one that exists is opened and revised as before.
      block: opts.mode === "new" ? await quoteBlockOf(db, l) : null,
      deptCodes: depts,
      items: items.map((i) => ({ deptCode: i.deptCode, description: i.description, quantity: i.quantity })),
      emails: emails.map((e) => ({ id: e.id, subject: e.subject, receivedAt: e.receivedAt?.toISOString() ?? null })),
    };
  }
  if (!companyId) return { error: "This enquiry has no company yet. Open the enquiry and choose or add the company first." };
  const [c] = await db.select().from(crmCompanies).where(and(eq(crmCompanies.id, companyId), isNull(crmCompanies.deletedAt)));
  if (!c) return { error: "This company could not be found." };
  const certs = await db.select({ kind: crmCertificates.kind, expiresOn: crmCertificates.expiresOn }).from(crmCertificates).where(eq(crmCertificates.companyId, c.id));
  const contacts = await db.select().from(crmContacts).where(and(eq(crmContacts.companyId, c.id), isNull(crmContacts.deletedAt))).orderBy(desc(crmContacts.isPrimary), asc(crmContacts.sortOrder));
  const cids = contacts.map((x) => x.id);
  const phones = cids.length ? await db.select().from(crmContactPhones).where(inArray(crmContactPhones.contactId, cids)).orderBy(asc(crmContactPhones.sortOrder)) : [];
  const emails = cids.length ? await db.select().from(crmContactEmails).where(inArray(crmContactEmails.contactId, cids)).orderBy(asc(crmContactEmails.sortOrder)) : [];
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  const labs = await db.select({ code: departments.code, name: departments.name }).from(departments).where(and(eq(departments.isLab, true), eq(departments.isActive, true))).orderBy(asc(departments.sortOrder));
  const facs = await db.select().from(quoteFacilities).where(eq(quoteFacilities.isActive, true)).orderBy(asc(quoteFacilities.sortOrder), asc(quoteFacilities.name));
  const codeOfFacility = new Map((await db.select().from(invoiceFacilityCodes)).map((x) => [x.facilityId, x.code]));
  const rates = await db.select().from(quoteRates).where(and(eq(quoteRates.companyId, c.id), eq(quoteRates.status, "ACTIVE")));
  const kinds = await db.select().from(quoteDiscountKinds);
  const terms = await db.select().from(crmPaymentTerms).where(eq(crmPaymentTerms.isActive, true)).orderBy(asc(crmPaymentTerms.sortOrder), asc(crmPaymentTerms.name));
  const ds = await db.select().from(quoteDeptSettings);
  return {
    mode: opts.mode,
    lead,
    company: { id: c.id, name: c.name, addressLines: [c.addressLine1, c.addressLine2].filter((x): x is string => !!x && !!x.trim()), city: c.city, pincode: c.pincode, gstin: c.gstin, redFlag: c.redFlag, redFlagReason: c.redFlagReason, certificates: certs },
    contacts: contacts.map((x) => ({ id: x.id, name: x.name, designation: x.designation, phones: phones.filter((p) => p.contactId === x.id).map((p) => p.number), emails: emails.filter((e) => e.contactId === x.id).map((e) => e.email) })),
    departments: labs,
    facilities: facs.map((f) => ({ deptCode: f.deptCode, name: f.name, ratePaise: f.ratePerHour != null ? toPaise(f.ratePerHour) : null, rateMsmePaise: f.rateMsme != null ? toPaise(f.rateMsme) : null, unitCode: f.unitCode ?? "", hsnSac: codeOfFacility.get(f.id) ?? "" })),
    rateKind: await rateKindForQuotation(db, c.id, leadId, c.name),
    rateRows: rates.map((r) => ({ kind: r.kind as RateRow["kind"], facility: r.facility, deptCode: r.deptCode, ratePaise: toPaise(r.ratePerHour), validFrom: r.validFrom, validTo: r.validTo, status: r.status })),
    discountKinds: DISCOUNT_KINDS.map((d) => {
      const k = kinds.find((x) => x.key === d.key);
      return { key: d.key, label: k?.label ?? d.label, pct: k?.pct != null ? Number(k.pct) : null, certificate: d.certificate };
    }),
    maxDiscountPct: row.quoteMaxDiscountPct != null ? Number(row.quoteMaxDiscountPct) : null,
    paymentTerms: terms.map((t) => ({ id: t.id, name: t.name })),
    tax: (() => {
      const place = customerPlace({ stateCode: c.stateCode, gstin: c.gstin, country: c.country });
      return { homeStateCode: row.homeStateCode, customerStateCode: place.stateCode, outsideIndia: place.outsideIndia };
    })(),
    defaults: {
      sacCode: row.quoteSacCode,
      taxRate: String(effectiveTaxRate(row.quoteTaxRate, row.gstPct)),
      leadTimeDays: row.quoteLeadTimeDays,
      validityDays: row.quoteValidityDays,
      chequePayee: row.quoteChequePayee,
      generalTerms: row.quoteDefaultTerms,
      deptTerms: Object.fromEntries(ds.filter((d) => d.terms?.trim()).map((d) => [d.deptCode, d.terms as string])),
    },
    alertDays: row.certificateAlertDays,
    witness: { ...(await readWitnessSettings(db)), trfWitnessed: await trfSaysWitnessed(db, leadId) },
    parts: leadId ? await partsOfLead(db, leadId) : [],
    outsourced: leadId && (await moduleOn("purchase")) ? await approvedPcsOfLead(db, leadId) : [],
    numberingProblem: counterChoiceProblem(row.quoteCounterScope, row.quoteCounterReset),
    today: todayInIndia(),
    existing,
    uploadEnv: opts.uploadEnv,
  };
}

// ---- One quotation, with everything beside it ----------------------------------------------------------------------------------------

export interface AcdriDetail {
  q: typeof quotations.$inferSelect;
  content: QuoteContent;
  sheet: SheetModel;
  revisions: { id: string; kind: string; label: string; status: string; reason: string; createdAt: string; by: string; requestId: string | null; emailSubject: string | null; emailFile: { id: string; name: string } | null; poFile: { id: string; name: string } | null; sheet: SheetModel }[];
  negotiations: { id: string; roundNo: number; heldOn: string; note: string; emailSubject: string | null; by: string }[];
  flows: { id: string; status: string; stage: string; summary: string; requestedAt: string }[];
  lead: { id: string; leadNo: string; title: string; stageKey: string | null; emails: { id: string; subject: string }[] } | null;
  company: { id: string; name: string; redFlag: boolean; redFlagReason: string | null } | null;
  hasTickets: boolean;
  trf: { id: string; status: string } | null;
  /**
   * A rate or discount waits for the request for approval (row 1 is asked by the head of the department): "needed" when something is
   * waiting for it; "mayAsk" when the signed-in person is one the approval table lists.
   */
  ask: { needed: boolean; mayAsk: boolean };
  /** Outsourced work whose approved vendor price is not the one on this quotation any more (only for people who quote): the PCS numbers. */
  vendorPriceChanged: string[];
  /** It has work done by a vendor, and this person may ask Purchase to negotiate it again. */
  mayAskNegotiate: boolean;
}

export async function getAcdriDetail(id: string): Promise<AcdriDetail | null> {
  await connection();
  const me = await need("quotes.view");
  if (!isUuid(id)) return null;
  const [q] = await db.select().from(quotations).where(and(eq(quotations.id, id), isNull(quotations.deletedAt)));
  if (!q || q.layout !== "ACDRI") return null;
  const { contentOfQuotation } = await import("@/db/quote-acdri-writer");
  const content = await contentOfQuotation(db, id);
  const revRows = await db.select().from(quoteRevisions).where(eq(quoteRevisions.quotationId, id)).orderBy(asc(quoteRevisions.createdAt));
  const [org, signs, labels] = await Promise.all([sheetOrg(), sheetSigns(q, revRows), discountLabels()]);
  const users = new Map((await db.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers)).map((u) => [u.id, u.n]));
  const emailIds = revRows.map((r) => r.emailId).filter(isUuid);
  const negs = await db.select().from(quoteNegotiations).where(eq(quoteNegotiations.quotationId, id)).orderBy(asc(quoteNegotiations.roundNo));
  const allEmailIds = [...new Set([...emailIds, ...negs.map((n) => n.emailId).filter(isUuid)])];
  const mails = allEmailIds.length ? await db.select({ id: crmLeadEmails.id, subject: crmLeadEmails.subject }).from(crmLeadEmails).where(inArray(crmLeadEmails.id, allEmailIds)) : [];
  const mailSubject = new Map(mails.map((m) => [m.id, m.subject]));
  const fileIds = [...new Set(revRows.flatMap((r) => [r.emailFileId, r.poFileId]).filter(isUuid))];
  const fileRows = fileIds.length ? await db.select({ id: files.id, name: files.fileName }).from(files).where(inArray(files.id, fileIds)) : [];
  const fileOf = (id: string | null) => {
    const f = id ? fileRows.find((x) => x.id === id) : null;
    return f ? { id: f.id, name: f.name } : null;
  };
  const flows = await db
    .select()
    .from(flowRequests)
    .where(or(and(eq(flowRequests.subjectKind, "quote_rate"), eq(flowRequests.subjectId, id)), and(eq(flowRequests.subjectKind, "quote_revision"), inArray(flowRequests.subjectId, revRows.length ? revRows.map((r) => r.id) : ["-"]))))
    .orderBy(desc(flowRequests.requestedAt));
  let lead: AcdriDetail["lead"] = null;
  if (q.leadId) {
    const [l] = await db.select().from(leads).where(eq(leads.id, q.leadId));
    if (l) {
      const [stage] = await db.select({ key: crmStages.key }).from(crmStages).where(eq(crmStages.id, l.stageId));
      const em = await db.select({ id: crmLeadEmails.id, subject: crmLeadEmails.subject }).from(crmLeadEmails).where(eq(crmLeadEmails.leadId, l.id)).orderBy(desc(crmLeadEmails.receivedAt));
      lead = { id: l.id, leadNo: l.leadNo, title: l.title, stageKey: stage?.key ?? null, emails: em };
    }
  }
  const [company] = q.companyId ? await db.select({ id: crmCompanies.id, name: crmCompanies.name, redFlag: crmCompanies.redFlag, redFlagReason: crmCompanies.redFlagReason }).from(crmCompanies).where(eq(crmCompanies.id, q.companyId)) : [];
  const { tickets } = await import("@/db/schema");
  const [t] = await db.select({ id: tickets.id }).from(tickets).where(eq(tickets.quotationId, id)).limit(1);
  const [trf] = q.leadId ? await db.select({ id: trfForms.id, status: trfForms.status }).from(trfForms).where(eq(trfForms.leadId, q.leadId)).orderBy(desc(trfForms.createdAt)).limit(1) : [];
  const make = (c: QuoteContent, label: string, who: SheetSign[]) => buildSheet({ content: c, quoteNo: q.quoteNo, revLabel: label, org, signs: who, discountLabels: labels });
  return {
    q,
    // The vendor's price of outsourced work stays on the server: only the quotation form (for people who quote) shows it.
    content: { ...content, lines: content.lines.map((l) => ({ ...l, vendorPaise: undefined })) },
    sheet: make(content, q.revLabel, signs.now),
    revisions: revRows.map((r) => ({
      id: r.id,
      kind: r.kind,
      label: r.label,
      status: r.status,
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
      by: r.createdBy ? (users.get(r.createdBy) ?? "") : "",
      requestId: r.requestId,
      emailSubject: r.emailId ? (mailSubject.get(r.emailId) ?? null) : null,
      emailFile: fileOf(r.emailFileId),
      poFile: fileOf(r.poFileId),
      sheet: make(r.snapshot, r.kind === "ORIGINAL" ? "" : r.label, signs.of.get(r.id) ?? []),
    })),
    negotiations: negs.map((n) => ({ id: n.id, roundNo: n.roundNo, heldOn: n.heldOn, note: n.note, emailSubject: n.emailId ? (mailSubject.get(n.emailId) ?? null) : null, by: n.createdBy ? (users.get(n.createdBy) ?? "") : "" })),
    flows: flows.map((f) => ({ id: f.id, status: f.status, stage: f.stage, summary: f.summary, requestedAt: f.requestedAt.toISOString() })),
    lead,
    company: company ?? null,
    hasTickets: !!t,
    mayAskNegotiate: !q.cancelledAt && (q.status === "DRAFT" || q.status === "SENT") && can(me, "quotes.edit") && content.lines.some((l) => l.pcsId) && (await moduleOn("purchase")),
    vendorPriceChanged: await (async () => {
      if (!q.leadId || q.cancelledAt || !can(me, "quotes.edit") || !content.lines.some((l) => l.pcsId) || !(await moduleOn("purchase"))) return [];
      const now = await approvedPcsOfLead(db, q.leadId);
      return now.filter((p) => content.lines.some((l) => l.pcsId === p.pcsId && l.vendorPaise !== p.vendorPaise)).map((p) => p.pcsNo);
    })(),
    trf: trf ?? null,
    ask: await (async () => {
      const needed = !q.cancelledAt && ((q.status === "DRAFT" && (q.approvalState === "TO_ASK" || q.approvalState === "REJECTED")) || revRows.some((r) => r.status === "TO_ASK"));
      return { needed, mayAsk: needed ? await mayAsk(db, "quote_special_rate", me.id) : false };
    })(),
  };
}

// ---- Customer history pop-up -----------------------------------------------------------------------------------------------------

export interface CustomerHistory {
  company: { id: string; name: string; redFlag: boolean; redFlagReason: string | null; redFlagAt: string | null };
  quotations: { id: string; quoteNo: string; revLabel: string; status: string; date: string; totalPaise: number; cancelled: boolean }[];
  negotiations: { quoteNo: string; roundNo: number; heldOn: string; note: string }[];
  issues: { id: string; note: string; at: string; by: string }[];
  /** An escalation already waiting for approval. */
  escalation: { id: string; status: string } | null;
  /** Row 23 is asked for by the people the approval table lists (the head of a department). */
  mayEscalate: boolean;
  /** Totals only, for people who make quotations. "OFF": Invoicing is switched off. Null: this person does not make quotations. */
  payments: CustomerTotals | "OFF" | null;
}

export async function getCustomerHistory(companyId: string): Promise<CustomerHistory | null> {
  await connection();
  const me = await need("quotes.view");
  if (!isUuid(companyId)) return null;
  const [c] = await db.select().from(crmCompanies).where(eq(crmCompanies.id, companyId));
  if (!c) return null;
  const qs = await db.select().from(quotations).where(and(eq(quotations.companyId, companyId), isNull(quotations.deletedAt))).orderBy(desc(quotations.quoteDate), desc(quotations.createdAt)).limit(50);
  const qids = qs.map((q) => q.id);
  const negs = qids.length ? await db.select().from(quoteNegotiations).where(inArray(quoteNegotiations.quotationId, qids)).orderBy(desc(quoteNegotiations.heldOn)).limit(50) : [];
  const issues = await db.select().from(companyIssues).where(eq(companyIssues.companyId, companyId)).orderBy(desc(companyIssues.createdAt)).limit(50);
  const users = new Map((await db.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers)).map((u) => [u.id, u.n]));
  const [esc] = await db.select({ id: flowRequests.id, status: flowRequests.status }).from(flowRequests).where(and(eq(flowRequests.subjectKind, "company_flag"), eq(flowRequests.subjectId, companyId), eq(flowRequests.status, "WAITING"))).limit(1);
  return {
    company: { id: c.id, name: c.name, redFlag: c.redFlag, redFlagReason: c.redFlagReason, redFlagAt: c.redFlagAt?.toISOString() ?? null },
    quotations: qs.map((q) => ({ id: q.id, quoteNo: q.quoteNo, revLabel: q.revLabel, status: q.status, date: q.quoteDate, totalPaise: toPaise(q.grandTotal), cancelled: !!q.cancelledAt })),
    negotiations: negs.map((n) => ({ quoteNo: qs.find((q) => q.id === n.quotationId)?.quoteNo ?? "", roundNo: n.roundNo, heldOn: n.heldOn, note: n.note })),
    issues: issues.map((i) => ({ id: i.id, note: i.note, at: i.createdAt.toISOString(), by: i.createdBy ? (users.get(i.createdBy) ?? "") : "" })),
    escalation: esc ?? null,
    mayEscalate: await mayAsk(db, "suspicious_party_escalation", me.id),
    payments: !can(me, "quotes.edit") ? null : (await moduleOn("invoicing")) ? await customerTotals(db, companyId) : "OFF",
  };
}

// ---- Rates page --------------------------------------------------------------------------------------------------------------------------

export interface RatesPage {
  companies: { id: string; name: string }[];
  /** `unitCode`: the unit the facility's rates are per (Issue #114), empty = per hour. */
  facilities: { deptCode: string; name: string; unitCode: string }[];
  departments: { code: string; name: string }[];
  rates: { id: string; companyId: string; companyName: string; kind: string; deptCode: string | null; facility: string; ratePaise: number; validFrom: string; validTo: string | null; note: string | null; status: string; requestId: string | null }[];
  contracts: { id: string; companyId: string; companyName: string; title: string; validFrom: string; validTo: string | null; note: string | null; status: string; fileId: string | null }[];
  /** A special rate (row 1) is asked for by the people the approval table lists (the head of a department). */
  canAskSpecial: boolean;
  /** A rate contract (row 17) likewise: Level 4 or Level 9 in the starting table. */
  canAskContract: boolean;
}

export async function getRatesPage(): Promise<RatesPage> {
  await connection();
  const me = await need("quotes.view");
  const companies = await db.select({ id: crmCompanies.id, name: crmCompanies.name }).from(crmCompanies).where(isNull(crmCompanies.deletedAt)).orderBy(asc(crmCompanies.name));
  const name = new Map(companies.map((c) => [c.id, c.name]));
  const depts = await db.select({ code: departments.code, name: departments.name }).from(departments).where(and(eq(departments.isLab, true), eq(departments.isActive, true))).orderBy(asc(departments.sortOrder));
  const facs = await db.select().from(quoteFacilities).where(eq(quoteFacilities.isActive, true)).orderBy(asc(quoteFacilities.name));
  const rates = await db.select().from(quoteRates).where(ne(quoteRates.status, "CANCELLED")).orderBy(desc(quoteRates.validFrom)).limit(500);
  const contracts = await db.select().from(quoteRateContracts).where(ne(quoteRateContracts.status, "CANCELLED")).orderBy(desc(quoteRateContracts.validFrom)).limit(200);
  return {
    canAskSpecial: await mayAsk(db, "quote_special_rate", me.id),
    canAskContract: await mayAsk(db, "rate_contract", me.id),
    companies,
    facilities: facs.map((f) => ({ deptCode: f.deptCode, name: f.name, unitCode: f.unitCode ?? "" })),
    departments: depts,
    rates: rates.map((r) => ({ id: r.id, companyId: r.companyId, companyName: name.get(r.companyId) ?? "", kind: r.kind, deptCode: r.deptCode, facility: r.facility, ratePaise: toPaise(r.ratePerHour), validFrom: r.validFrom, validTo: r.validTo, note: r.note, status: r.status, requestId: r.requestId })),
    contracts: contracts.map((c) => ({ id: c.id, companyId: c.companyId, companyName: name.get(c.companyId) ?? "", title: c.title, validFrom: c.validFrom, validTo: c.validTo, note: c.note, status: c.status, fileId: c.fileId })),
  };
}

// ---- TRF outbox -----------------------------------------------------------------------------------------------------------------------

export interface OutboxRow {
  id: string;
  trfId: string;
  leadId: string;
  leadNo: string;
  company: string;
  toEmail: string;
  subject: string;
  body: string;
  status: string;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
}

export async function getOutbox(): Promise<OutboxRow[]> {
  await connection();
  await need("quotes.trf");
  const rows = await db
    .select({ o: trfOutbox, leadNo: leads.leadNo, company: leads.companyName })
    .from(trfOutbox)
    .innerJoin(leads, eq(leads.id, trfOutbox.leadId))
    .orderBy(desc(trfOutbox.createdAt))
    .limit(200);
  return rows.map(({ o, leadNo, company }) => ({ id: o.id, trfId: o.trfId, leadId: o.leadId, leadNo, company, toEmail: o.toEmail, subject: o.subject, body: o.body, status: o.status, error: o.error, createdAt: o.createdAt.toISOString(), sentAt: o.sentAt?.toISOString() ?? null }));
}

void sql;
