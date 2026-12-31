/**
 * ACDRI's quotation sheet (Module 4). A quotation is made from a CRM enquiry; the company, address, GST, contact and reference
 * email are COPIED onto it, so a later edit of the company never changes an issued quotation. Lines are test details, facility,
 * rate per unit (per hour unless the line says another) and quantity; value = rate x quantity; a total at the bottom.
 *
 * Rates: a rate that departs from what is authorised (the customer's rate card, an approved special rate, or the facility list) is
 * a deviation and needs the approval table's row 1 (a special rate: HOD, AGM, MD). A special discount always needs the MD.
 * Revisions and amendments (and supplementary quotations) keep their own number (R1, R2... S1...), a reason and the history; they
 * need approval (rows 2 and 3) only when a rate goes below the approved rate or the payment terms change.
 *
 * Kept free of Next.js imports so scripts and tests can use it.
 */
import { acceptBlockedText, REVISION_CHANGES, REVISION_OPEN } from "@/lib/quotes/revision-open";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { reportActivity } from "../lib/auth/actor";
import { financialYear, paiseToRupeeString, toPaise } from "@/lib/pricing";
import { cleanReason, withReason } from "@/lib/reason";
import { counterChoiceProblem, counterKey, formatQuoteNumber, isCounterReset, isCounterScope, revisionLabel } from "@/lib/quotes/number";
import { halvesMode, lineProblem, lineValuePaise, combinedTickedPct, sheetTotals, type Totals } from "@/lib/quotes/lines";
import { quoteBlockOf } from "./quote-gate";
import { rateKindForQuotation } from "./quote-rate-kind";
import { hasAnyListRate, listRateFor, missingKindRateProblem } from "@/lib/quotes/rate-kind";
import { belowVendorPrice, outsourcedNeedsApproval } from "@/lib/quotes/outsourced";
import { hoursTimesSamples, unitOf } from "@/lib/quotes/units";
import { pctText, witnessOf, type WitnessTerms } from "@/lib/quotes/witness";
import { customerPlace, effectiveTaxRate, quoteTaxMode, splitTax, taxStateProblem, type QuoteTaxMode, type TaxSplit } from "@/lib/quotes/tax";
import { CODE_WRONG, codeOfLine, readCode } from "@/lib/quotes/line-codes";
import { authorisedRate, certificateProblem, DISCOUNT_KINDS, isDeviation, sameFacility, type Authorised, type RateRow } from "@/lib/quotes/rates";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { customerOfCompany } from "./company-customer";
import { approvedPcsOfLead } from "./quote-pcs-read";
import { mayAsk, raiseFlow, tellAskers } from "./flow-writer";
import { syncLeadValueFromQuotation } from "./lead-links";
import { logLeadEvent, moveLead } from "./lead-writer";
import { linkAcceptedQuotation } from "./project-writer";
import { nextQuoteSeq, snapshotOf, UserFacingError } from "./quote-writer";
import {
  companyIssues,
  crmCertificates,
  crmCompanies,
  crmCompanyTypes,
  crmContactEmails,
  crmContactPhones,
  crmContacts,
  crmCustomerTypes,
  crmPaymentTerms,
  crmNdas,
  crmStages,
  customers,
  files,
  leads,
  quotationItems,
  quotations,
  quoteDiscountKinds,
  invoiceFacilityCodes,
  quoteFacilities,
  quoteNegotiations,
  quoteRates,
  quoteRevisions,
  quoteSignoffs,
  settings as settingsTable,
  tickets,
  type CompanySnapshot,
  type QuoteContent,
  type Settings,
} from "./schema";

/** The CRM stages an enquiry can be quoted from: Quotation, Approvals, Quotation to Customer, Negotiation and ERP Quotation (steps 5 to 7, 10 and 11). */
export const QUOTE_STAGE_KEYS = ["quotation", "approvals", "quotation_to_customer", "negotiation", "erp_quotation"] as const;
export const STAGE_NOT_QUOTABLE = "A quotation is made from an enquiry at the Quotation, Approvals, Quotation to Customer, Negotiation or ERP Quotation step. Move the enquiry there first.";

const AREA = "Quotations";
export const QUOTE_ENTITY = "quotation";

// ---- Defaults the app adds the first time they are needed ---------------------------------------------------------------------

export const SIGNOFF_DEFAULTS = [
  { position: 1, label: "Created by", token: "level:11" },
  { position: 2, label: "Checked by", token: "agm" },
  { position: 3, label: "Approved by", token: "md" },
];

/** The three sign-off lines and the four discount tick boxes (with no percentages). Never overwrites what an admin changed. */
export async function ensureQuoteDefaults(db: DB | Tx) {
  await db.insert(quoteSignoffs).values(SIGNOFF_DEFAULTS).onConflictDoNothing();
  await db.insert(quoteDiscountKinds).values(DISCOUNT_KINDS.map((k, i) => ({ key: k.key, label: k.label, pct: null, sortOrder: i }))).onConflictDoNothing();
}

// ---- Input ---------------------------------------------------------------------------------------------------------------------------

export interface QuoteSheetInput {
  leadId: string | null;
  companyId: string;
  contactId: string | null;
  deptCode: string;
  subject: string;
  quoteDate: string;
  validUntil: string;
  sacCode: string;
  leadTimeDays: number | null;
  kindAttention: string;
  contactDetails: string;
  contactEmail: string;
  refEmailSubject: string;
  refEmailDate: string | null;
  /**
   * `hours` is the quantity in the line's unit, or for hours x samples the hours. `unitCode` is only read for a facility that is not on
   * the list (a list facility has its own unit); `samples` only for an hours x samples line.
   */
  lines: { testDetails: string; facility: string; ratePaise: number; hours: number; unitCode?: string | null; samples?: number | null; /** Outsourced work: the approved PCS this line is priced from; the rate is then for the whole job. */ pcsId?: string | null; /** The HSN / SAC code typed on a line whose facility has none. */ hsnSac?: string | null }[];
  discountKinds: string[];
  specialDiscountPct: number | null;
  /** Issue #112: the "Witness charges" tick box. Left out = not ticked. */
  witness?: boolean;
  paymentTermId: string | null;
  /** "Other": the terms written by hand. Read only when nothing on the list is chosen. */
  paymentTermsOther?: string;
  /** The final wording (the department's, or the person's override). */
  terms: string;
  termsOverridden: boolean;
}

interface Built {
  content: QuoteContent;
  totals: Totals;
  /** Lines whose rate differs from the authorised one (row 1). */
  deviations: { facility: string; ratePaise: number; /** Null: nothing authorises a rate for this facility (no list rate, or not on the department's list), so the typed rate itself is what is approved (Issue #113). */ authorisedPaise: number | null; /** What the rates are per, in words ("per hour", "per sample"). */ per: string; /** Outsourced work quoted below the vendor's price (authorisedPaise is then that price). */ outsourced?: boolean }[];
  specialPct: number | null;
  /** CGST + SGST or IGST (Issue #100), as saved with the content. */
  tax: TaxSplit;
  company: typeof crmCompanies.$inferSelect;
  settings: Settings;
}

const dateOk = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * The list-rate kind a line carried when the quotation was saved, if it still stands: the earlier line has the same facility and rate, was a list-rate line,
 * and the facility's list rate of that kind is still that rate. Each earlier line is used once (the same index first, then the next that matches).
 */
function carriedKind(prior: Prior | undefined, used: Set<number>, index: number, l: QuoteSheetInput["lines"][number], list: { rateMsmePaise: number | null; rateOemPaise: number | null }): "MSME" | "OEM" | null {
  const before = prior?.lines;
  if (!before?.length) return null;
  const same = (p: QuoteContent["lines"][number], at: number) => !used.has(at) && p.rateSource === "LIST" && p.ratePaise === l.ratePaise && sameFacility(p.facility, l.facility);
  const at = before[index] && same(before[index], index) ? index : before.findIndex(same);
  if (at < 0) return null;
  const kind = before[at].rateKind ?? prior?.rateKind ?? null;
  if (!kind || listRateFor(kind, list) !== l.ratePaise) return null;
  used.add(at);
  return kind;
}

/** What a quotation already holds, when it is changed (a draft saved again, a revision). */
interface Prior {
  witness?: WitnessTerms | null;
  lines?: QuoteContent["lines"];
  /** The quotation's own rate kind (the older way of saying it, for lines saved before they carried their own). */
  rateKind?: "MSME" | "OEM" | null;
}

/**
 * `prior`: what the quotation already holds (a change of a saved quotation).
 *  - the witness charge keeps its percentage and what it is taken on, even when Settings were changed since; a quotation that holds none takes the
 *    Settings of now;
 *  - a line that carries a list rate keeps it: when the company's type has changed since, a line that still has the facility's list rate of the kind it
 *    carried (MSME or OEM) stays a list-rate line of that kind; it is not turned into a typed rate, and it does not need the company's type to be clear.
 */
async function buildContent(tx: Tx | DB, input: QuoteSheetInput, prior?: Prior): Promise<Built> {
  const [company] = await tx.select().from(crmCompanies).where(and(eq(crmCompanies.id, input.companyId), isNull(crmCompanies.deletedAt)));
  if (!company) throw new UserFacingError("This company could not be found.");
  const [s] = await tx.select().from(settingsTable).where(eq(settingsTable.id, 1));
  if (!s) throw new Error("Settings are missing. Run the seed script.");
  if (!input.subject.trim()) throw new UserFacingError("Please write the subject of the quotation.");
  if (!dateOk(input.quoteDate) || !dateOk(input.validUntil)) throw new UserFacingError("Please choose the dates.");
  if (input.validUntil < input.quoteDate) throw new UserFacingError("“Valid until” must be on or after the quotation date.");
  if (!input.deptCode) throw new UserFacingError("Please choose the department.");
  if (!input.lines.length) throw new UserFacingError("Please add at least one line.");
  if (input.lines.length > 100) throw new UserFacingError("Please keep the quotation to 100 lines.");
  const today = todayInIndia();

  const rates = await tx.select().from(quoteRates).where(and(eq(quoteRates.companyId, company.id), eq(quoteRates.status, "ACTIVE")));
  const rateRows: RateRow[] = rates.map((r) => ({ kind: r.kind as RateRow["kind"], facility: r.facility, deptCode: r.deptCode, ratePaise: toPaise(r.ratePerHour), validFrom: r.validFrom, validTo: r.validTo, status: r.status }));
  const facilities = await tx.select().from(quoteFacilities).where(and(eq(quoteFacilities.deptCode, input.deptCode), eq(quoteFacilities.isActive, true)));

  const codes = new Map((await tx.select().from(invoiceFacilityCodes)).map((x) => [x.facilityId, x.code]));

  // Which of the facility list's two rates this customer gets (Issue #113): by the enquiry's (else the company's) customer type. Nothing is guessed.
  const kindOfCustomer = await rateKindForQuotation(tx, company.id, input.leadId, company.name);
  const listKinds = new Set<"MSME" | "OEM">();
  const matchedPrior = new Set<number>();

  // Outsourced work: the approved statements of this enquiry. A line already on the quotation keeps its vendor price while its statement is being changed.
  const wanted = input.lines.map((l) => l.pcsId).filter((x): x is string => !!x);
  if (new Set(wanted).size !== wanted.length) throw new UserFacingError("The same outsourced work is on the quotation twice. Please remove one of the lines.");
  const statements = wanted.length && input.leadId ? await approvedPcsOfLead(tx, input.leadId) : [];

  const deviations: Built["deviations"] = [];
  const lines: QuoteContent["lines"] = [];
  for (const [i, l] of input.lines.entries()) {
    if (l.pcsId) {
      const vendorPaise = statements.find((p) => p.pcsId === l.pcsId)?.vendorPaise ?? prior?.lines?.find((p) => p.pcsId === l.pcsId)?.vendorPaise;
      if (vendorPaise == null) throw new UserFacingError(`Line ${i + 1}: the price comparison (PCS) for this work is not approved for this enquiry, so its price cannot be used yet.`);
      const problem = lineProblem({ testDetails: l.testDetails, facility: l.facility, ratePaise: l.ratePaise, hours: 1, unitCode: "PER_JOB" });
      if (problem) throw new UserFacingError(`Line ${i + 1}: ${problem}`);
      lines.push({ testDetails: l.testDetails.trim(), facility: l.facility.trim(), ratePaise: l.ratePaise, hours: 1, unitCode: "PER_JOB", samples: null, authorisedRatePaise: null, rateSource: "PCS", rateKind: null, pcsId: l.pcsId, vendorPaise });
      continue;
    }
    if (l.unitCode === "PER_JOB") throw new UserFacingError(`Line ${i + 1}: a price for the whole job is only for outsourced work with an approved PCS. Please choose another unit.`);
    const fac = facilities.find((f) => f.name.trim().toLowerCase() === l.facility.trim().toLowerCase());
    // A facility on the list has its own unit; one that is only typed takes the unit chosen on the line (per hour when none).
    const unit = unitOf(fac ? fac.unitCode : l.unitCode);
    const p = lineProblem({ testDetails: l.testDetails, facility: l.facility, ratePaise: l.ratePaise, hours: l.hours, unitCode: unit.code, samples: l.samples });
    if (p) throw new UserFacingError(`Line ${i + 1}: ${p}`);
    const quantity = unit.twoBoxes ? hoursTimesSamples(l.hours, l.samples ?? 0) : l.hours;
    const listPaise = fac ? { rateMsmePaise: fac.rateMsme != null ? toPaise(fac.rateMsme) : null, rateOemPaise: fac.ratePerHour != null ? toPaise(fac.ratePerHour) : null } : null;
    // A line that carried a list rate when it was saved keeps the kind it carried, as long as it still has the facility's list rate of that kind.
    const carried = listPaise ? carriedKind(prior, matchedPrior, i, l, listPaise) : null;
    const kindForLine = carried ?? kindOfCustomer.kind;
    const listRate = listPaise ? listRateFor(kindForLine, listPaise) : null;
    const auth: Authorised | null = authorisedRate(l.facility, input.deptCode, input.quoteDate, rateRows, listRate);
    // The facility has list rates but nothing says which applies to this customer, and no special or customer rate covers it: the rate cannot be checked.
    if (!kindForLine && listPaise && hasAnyListRate(listPaise) && !auth) throw new UserFacingError(`Line ${i + 1}: ${kindOfCustomer.problem}`);
    // The customer's kind is known but the facility has no rate of that kind (only the other one): a list-rate line is refused, nothing is borrowed.
    const noRate = listPaise && !auth ? missingKindRateProblem(kindForLine, l.facility, listPaise) : "";
    if (noRate) throw new UserFacingError(`Line ${i + 1}: ${noRate}`);
    // A listed facility gives its code; one without a code needs it typed on the line, and never takes the usual one (Issue #164).
    const facCode = fac ? (codes.get(fac.id) ?? "") : undefined;
    if (fac && !facCode && readCode(l.hsnSac) === null) throw new UserFacingError(`Line ${i + 1}: ${CODE_WRONG}`);
    const hsnSac = codeOfLine(facCode, l.hsnSac);
    const dev = isDeviation(l.ratePaise, auth);
    if (dev && auth) deviations.push({ facility: l.facility.trim(), ratePaise: l.ratePaise, authorisedPaise: auth.ratePaise, per: unit.per });
    // Nothing authorises the typed rate: the facility has no list rate, or its name is not on the department's list (else a slightly different
    // name would pass over the approval). A department with no facility list has nothing to compare with, so it types its rates as before.
    else if (facilities.length && !auth) deviations.push({ facility: l.facility.trim(), ratePaise: l.ratePaise, authorisedPaise: null, per: unit.per });
    const rateSource = dev || !auth ? "TYPED" : auth.source;
    // The kind belongs only to a line that really was priced at a list rate: a typed-over, special or customer-rate-card line has none.
    const rateKind = rateSource === "LIST" ? kindForLine : null;
    if (rateKind) listKinds.add(rateKind);
    lines.push({ testDetails: l.testDetails.trim(), facility: l.facility.trim(), ratePaise: l.ratePaise, hours: quantity, unitCode: unit.code, samples: unit.twoBoxes ? l.samples ?? null : null, authorisedRatePaise: auth?.ratePaise ?? null, rateSource, rateKind, hsnSac });
  }

  // Discounts: tick boxes that combine; MCCIA and MSME need a certificate that has not run out.
  const kinds = await tx.select().from(quoteDiscountKinds);
  const certs = await tx.select({ kind: crmCertificates.kind, expiresOn: crmCertificates.expiresOn }).from(crmCertificates).where(eq(crmCertificates.companyId, company.id));
  const values: Record<string, number | null> = Object.fromEntries(kinds.map((k) => [k.key, k.pct != null ? Number(k.pct) : null]));
  const ticked = [...new Set(input.discountKinds)];
  for (const key of ticked) {
    const def = DISCOUNT_KINDS.find((d) => d.key === key);
    if (!def) throw new UserFacingError("That discount is not one of the tick boxes.");
    const problem = certificateProblem(def, certs, today);
    if (problem) throw new UserFacingError(`${def.label}: ${problem}`);
  }
  const max = s.quoteMaxDiscountPct != null ? Number(s.quoteMaxDiscountPct) : null;
  const tickedPct = combinedTickedPct(ticked, values, max);
  const special = input.specialDiscountPct != null && input.specialDiscountPct > 0 ? input.specialDiscountPct : null;
  if (special != null && special > 100) throw new UserFacingError("A discount cannot be more than 100%.");
  // After the discounts, so a discount cannot take outsourced work below what the vendor charges without anyone seeing it.
  for (const l of lines) if (belowVendorPrice(l, tickedPct + (special ?? 0))) deviations.push({ facility: l.facility, ratePaise: l.ratePaise, authorisedPaise: l.vendorPaise ?? null, per: "for the job", outsourced: true });

  // The rate is Settings > Quotations "Tax rate", else the standard GST rate in Settings; the split follows the customer's state (Issue #100).
  const taxRate = effectiveTaxRate(s.quoteTaxRate, s.gstPct);
  let witness: WitnessTerms | null = null;
  if (input.witness) {
    witness = prior?.witness ?? witnessOf(s.quoteWitnessPct, s.quoteWitnessBase);
    if (!witness) throw new UserFacingError("The witness charge is not set up yet. An Admin sets its percentage in Settings > Quotations. Until then, please leave “Witness charges” unticked.");
  }
  const place = customerPlace({ stateCode: company.stateCode, gstin: company.gstin, country: company.country });
  const totals = sheetTotals(lines, tickedPct, special, taxRate, witness, quoteTaxMode(s.homeStateCode, place));
  const stateProblem = taxStateProblem({ taxPaise: totals.taxPaise, homeStateCode: s.homeStateCode, place });
  if (stateProblem) throw new UserFacingError(stateProblem);
  const taxMode: QuoteTaxMode | null = totals.taxPaise > 0 ? quoteTaxMode(s.homeStateCode, place) : null;

  let paymentTermsText = "";
  if (input.paymentTermId) {
    const [pt] = await tx.select({ name: crmPaymentTerms.name }).from(crmPaymentTerms).where(eq(crmPaymentTerms.id, input.paymentTermId));
    if (!pt) throw new UserFacingError("That payment term is not on the list any more. Please choose another.");
    paymentTermsText = pt.name;
  } else {
    paymentTermsText = (input.paymentTermsOther ?? "").replace(/\s+/g, " ").trim();
    if (paymentTermsText.length > 300) throw new UserFacingError("Please keep the payment terms under 300 characters.");
  }
  if (input.terms.length > 6000) throw new UserFacingError("Please keep the terms under 6,000 characters.");
  const snapshot: CompanySnapshot = {
    name: company.name,
    addressLines: [company.addressLine1, company.addressLine2].filter((x): x is string => !!x && !!x.trim()),
    gstin: company.gstin,
    city: company.city,
    pincode: company.pincode,
  };
  const content: QuoteContent = {
    deptCode: input.deptCode,
    subject: input.subject.trim(),
    quoteDate: input.quoteDate,
    validUntil: input.validUntil,
    sacCode: input.sacCode.trim(),
    leadTimeDays: input.leadTimeDays,
    taxRate: String(taxRate),
    taxMode,
    equalHalves: true,
    // One kind when every list-rate line used the same; none when no line did, or when they differ (each line then says which).
    rateKind: listKinds.size === 1 ? [...listKinds][0] : null,
    company: snapshot,
    contactId: input.contactId,
    kindAttention: input.kindAttention.trim(),
    contactDetails: input.contactDetails.trim(),
    contactEmail: input.contactEmail.trim(),
    refEmailSubject: input.refEmailSubject.trim(),
    refEmailDate: input.refEmailDate,
    lines,
    discountKinds: ticked,
    discountPct: tickedPct,
    specialDiscountPct: special,
    witness,
    paymentTermId: input.paymentTermId,
    paymentTermsText,
    terms: input.terms.trim(),
    termsOverridden: input.termsOverridden,
  };
  return { content, totals, deviations, specialPct: special, tax: splitTax(totals.taxPaise, taxMode), company, settings: s };
}

// ---- The draft customer a quotation hangs on --------------------------------------------------------------------------------------

/** The company's billing customer; a draft one (never listed, finished later) when it has none yet. */
export async function ensureCustomerForCompany(tx: Tx, companyId: string): Promise<string> {
  const [c] = await tx.select().from(crmCompanies).where(eq(crmCompanies.id, companyId));
  if (!c) throw new UserFacingError("This company could not be found.");
  const existing = await customerOfCompany(tx, companyId);
  if (existing) return existing.id;
  const types = await tx
    .select({ name: crmCustomerTypes.name })
    .from(crmCompanyTypes)
    .innerJoin(crmCustomerTypes, eq(crmCustomerTypes.id, crmCompanyTypes.typeId))
    .where(eq(crmCompanyTypes.companyId, companyId));
  const has = (n: string) => types.some((t) => t.name.toLowerCase().includes(n));
  const [main] = await tx.select().from(crmContacts).where(and(eq(crmContacts.companyId, companyId), isNull(crmContacts.deletedAt))).orderBy(desc(crmContacts.isPrimary), asc(crmContacts.sortOrder)).limit(1);
  const phone = main ? (await tx.select({ n: crmContactPhones.number }).from(crmContactPhones).where(eq(crmContactPhones.contactId, main.id)).orderBy(asc(crmContactPhones.sortOrder)).limit(1))[0]?.n : "";
  const email = main ? (await tx.select({ e: crmContactEmails.email }).from(crmContactEmails).where(eq(crmContactEmails.contactId, main.id)).orderBy(asc(crmContactEmails.sortOrder)).limit(1))[0]?.e : "";
  const [created] = await tx
    .insert(customers)
    .values({
      companyName: c.name,
      category: has("msme") ? "MSME" : has("oem") ? "OEM" : "TIER2",
      addressLine1: c.addressLine1 ?? "",
      addressLine2: c.addressLine2,
      city: c.city ?? "",
      state: "",
      stateCode: c.stateCode ?? "",
      pincode: c.pincode ?? "",
      gstRegistered: c.gstRegistered ?? !!c.gstin,
      gstin: c.gstin,
      pan: c.pan ?? "",
      pocName: main?.name ?? c.name,
      pocDesignation: main?.designation ?? null,
      pocPhone: phone ?? "",
      pocEmail: email ?? "",
      status: "DRAFT",
      crmCompanyId: companyId,
    })
    .returning({ id: customers.id });
  return created.id;
}

// ---- Writing a quotation's content -----------------------------------------------------------------------------------------------

const money = paiseToRupeeString;

function headerOf(b: Built, input: { leadId?: string | null }) {
  const c = b.content;
  return {
    priceType: "ACDRI",
    memberDiscountPct: String(c.discountPct),
    gstPct: String(c.taxRate ?? 0),
    subject: c.subject,
    quoteDate: c.quoteDate,
    validUntil: c.validUntil,
    subtotal: money(b.totals.subtotalPaise),
    discountTotal: money(b.totals.discountPaise),
    taxableValue: money(b.totals.taxablePaise),
    cgst: money(b.tax.cgstPaise),
    sgst: money(b.tax.sgstPaise),
    igst: money(b.tax.igstPaise),
    roundOff: "0",
    taxTotal: money(b.totals.taxPaise),
    grandTotal: money(b.totals.totalPaise),
    terms: c.terms,
    layout: "ACDRI",
    companyId: b.company.id,
    contactId: c.contactId,
    deptCode: c.deptCode,
    companySnapshot: c.company,
    sacCode: c.sacCode,
    leadTimeDays: c.leadTimeDays,
    taxRate: c.taxRate,
    rateKind: c.rateKind ?? null,
    refEmailSubject: c.refEmailSubject || null,
    refEmailDate: c.refEmailDate,
    kindAttention: c.kindAttention || null,
    contactDetails: c.contactDetails || null,
    contactEmail: c.contactEmail || null,
    paymentTermId: c.paymentTermId,
    paymentTermsText: c.paymentTermsText || null,
    termsOverridden: c.termsOverridden,
    discountKinds: c.discountKinds,
    specialDiscountPct: c.specialDiscountPct != null ? String(c.specialDiscountPct) : null,
    witnessPct: c.witness ? String(c.witness.pct) : null,
    witnessBase: c.witness ? c.witness.base : null,
    witnessCharge: money(b.totals.witnessPaise),
    ...(input.leadId !== undefined && input.leadId !== null ? { leadId: input.leadId } : {}),
  };
}

function itemRows(content: QuoteContent, quotationId: string) {
  return content.lines.map((l, i) => ({
    quotationId,
    sortOrder: i,
    serviceId: null,
    deptCode: content.deptCode,
    description: l.testDetails,
    unitType: null,
    // Issue #114: the line's own unit. Hours is kept for the hour units (what the planner and the invoice read); billableQty is always the quantity.
    unitLabel: unitOf(l.unitCode).per,
    unitCode: unitOf(l.unitCode).code,
    hours: unitOf(l.unitCode).code === "PER_HOUR" || unitOf(l.unitCode).code === "PER_HOUR_3_SAMPLES" ? String(l.hours) : null,
    samples: unitOf(l.unitCode).twoBoxes && l.samples ? Math.round(l.samples) : null,
    billableQty: String(l.hours),
    listRate: money(l.ratePaise),
    discountPct: "0",
    finalRate: money(l.ratePaise),
    isCustomRate: l.rateSource === "TYPED",
    isCustomItem: true,
    amount: money(lineValuePaise(l)),
    facility: l.facility,
    rateSource: l.rateSource,
    rateKind: l.rateKind ?? null,
    authorisedRate: l.authorisedRatePaise != null ? money(l.authorisedRatePaise) : null,
    pcsId: l.pcsId ?? null,
    vendorPrice: l.vendorPaise != null ? money(l.vendorPaise) : null,
    hsnSac: l.hsnSac ?? null,
  }));
}

async function replaceItems(tx: Tx, quotationId: string, content: QuoteContent) {
  await tx.delete(quotationItems).where(eq(quotationItems.quotationId, quotationId));
  await tx.insert(quotationItems).values(itemRows(content, quotationId));
}

/** Rebuilds the QuoteContent of what is stored now (for the form's first values and for the first snapshot). */
export async function contentOfQuotation(tx: Tx | DB, id: string): Promise<QuoteContent> {
  const [q] = await tx.select().from(quotations).where(eq(quotations.id, id));
  if (!q || !q.companySnapshot) throw new UserFacingError("This quotation could not be found.");
  const items = await tx.select().from(quotationItems).where(eq(quotationItems.quotationId, id)).orderBy(asc(quotationItems.sortOrder));
  return {
    deptCode: q.deptCode ?? "",
    subject: q.subject,
    quoteDate: q.quoteDate,
    validUntil: q.validUntil,
    sacCode: q.sacCode ?? "",
    leadTimeDays: q.leadTimeDays,
    taxRate: q.taxRate,
    // The split is read back from the three amounts saved on the quotation; an older quotation has none and keeps its single tax row.
    taxMode: toPaise(q.igst) > 0 ? "IGST" : toPaise(q.cgst) > 0 ? "CGST_SGST" : undefined,
    // Two equal amounts give the same figures either way; only a quotation saved before the equal halves can hold an odd paisa, and it keeps it.
    equalHalves: toPaise(q.cgst) === toPaise(q.sgst),
    company: q.companySnapshot,
    contactId: q.contactId,
    kindAttention: q.kindAttention ?? "",
    contactDetails: q.contactDetails ?? "",
    contactEmail: q.contactEmail ?? "",
    refEmailSubject: q.refEmailSubject ?? "",
    refEmailDate: q.refEmailDate,
    lines: items.map((it) => ({
      testDetails: it.description,
      facility: it.facility ?? "",
      ratePaise: toPaise(it.finalRate),
      // A line saved before units (no unit code) has its hours in `hours`; a later one has its quantity in billableQty (hours x samples: the product).
      hours: Number(it.unitCode ? it.billableQty : (it.hours ?? it.billableQty)),
      unitCode: it.unitCode ?? null,
      samples: it.samples ?? null,
      authorisedRatePaise: it.authorisedRate != null ? toPaise(it.authorisedRate) : null,
      rateSource: it.rateSource ?? "TYPED",
      rateKind: it.rateKind === "MSME" || it.rateKind === "OEM" ? it.rateKind : null,
      ...(it.hsnSac != null ? { hsnSac: it.hsnSac } : {}),
      ...(it.pcsId ? { pcsId: it.pcsId, vendorPaise: it.vendorPrice != null ? toPaise(it.vendorPrice) : null } : {}),
    })),
    rateKind: q.rateKind === "MSME" || q.rateKind === "OEM" ? q.rateKind : null,
    discountKinds: q.discountKinds,
    discountPct: Number(q.memberDiscountPct),
    specialDiscountPct: q.specialDiscountPct != null ? Number(q.specialDiscountPct) : null,
    witness: witnessOf(q.witnessPct, q.witnessBase),
    paymentTermId: q.paymentTermId,
    paymentTermsText: q.paymentTermsText ?? "",
    terms: q.terms,
    termsOverridden: q.termsOverridden,
  };
}

const personName = async (tx: Tx | DB, userId: string) => (await tx.execute<{ n: string }>(sql`select full_name as n from app_users where id = ${userId}`)).rows[0]?.n ?? "Someone";

const moneyText = (p: number) => `Rs ${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A few words about the witness charge for the history of a quotation: added, removed or kept; nothing when there was none before and none now. */
function witnessNote(before: WitnessTerms | null, b: Pick<Built, "content" | "totals">): string {
  const now = b.content.witness ?? null;
  if (!before && !now) return "";
  if (!now) return " The witness charge was removed.";
  const words = `${pctText(now.pct)}%, ${moneyText(b.totals.witnessPaise)}`;
  return before ? ` The witness charge is kept (${words}).` : ` A witness charge was added (${words}).`;
}

/** What the HOD, AGM and MD are asked to approve, in plain words. */
function approvalSummary(quoteNo: string, b: Pick<Built, "deviations" | "specialPct">): string {
  const parts: string[] = [];
  const differ = b.deviations.filter((d) => d.authorisedPaise != null && !d.outsourced);
  // The vendor's price is not written here: everyone who can open the quotation sees this sentence.
  const belowVendor = b.deviations.filter((d) => d.outsourced);
  const noRate = b.deviations.filter((d) => d.authorisedPaise == null);
  if (differ.length) parts.push(`${differ.length} rate${differ.length === 1 ? "" : "s"} differ${differ.length === 1 ? "s" : ""} from the authorised rate (${differ.map((d) => `${d.facility}: ${moneyText(d.ratePaise)} instead of ${moneyText(d.authorisedPaise as number)} ${d.per}`).join("; ")})`);
  if (noRate.length) parts.push(`${noRate.length} typed rate${noRate.length === 1 ? "" : "s"} for a facility with no list rate, or not on the department's list (${noRate.map((d) => `${d.facility}: ${moneyText(d.ratePaise)} ${d.per}`).join("; ")})`);
  if (belowVendor.length) parts.push(`outsourced work that comes to less than the vendor's approved price after the discounts (${belowVendor.map((d) => `${d.facility}: ${moneyText(d.ratePaise)}`).join("; ")})`);
  if (b.specialPct != null) parts.push(`a special discount of ${b.specialPct}%`);
  return `Quotation ${quoteNo}: ${parts.join(" and ")}`;
}

/** History's words when the payment terms were written by hand, or changed from or to such words. */
function termsNote(before: { paymentTermId: string | null; paymentTermsText: string | null } | null, now: QuoteContent): string {
  const old = before?.paymentTermsText?.trim() ?? "";
  if (old === now.paymentTermsText || (now.paymentTermId && (!before || before.paymentTermId || !old))) return "";
  if (!now.paymentTermsText) return old ? ` The payment terms "${old}" were taken off.` : "";
  return ` Payment terms${now.paymentTermId ? "" : " (Other)"}: "${now.paymentTermsText}"${old ? `, before "${old}"` : ""}.`;
}

// ---- Create ----------------------------------------------------------------------------------------------------------------------------

// ---- The running number ----------------------------------------------------------------------------------------------------------------

/**
 * The next free number, from the counter the Settings choose (one for the institute or one for each department; starting again every
 * month or every financial year). Nothing is chosen for ACDRI: without both choices no number is given. A number that is already on a
 * quotation is skipped, so a number is never used twice, even if the pattern or the choices are changed later.
 * "fy" is the counter key (stored on the quotation so that (fy, seq) stays unique); it is not the financial year.
 */
export async function takeQuoteNumber(tx: Tx, s: Pick<Settings, "quoteNumberPattern" | "quoteNumberPrefix" | "quoteCounterScope" | "quoteCounterReset">, deptCode: string, quoteDate: string) {
  const problem = counterChoiceProblem(s.quoteCounterScope, s.quoteCounterReset);
  if (problem || !isCounterScope(s.quoteCounterScope) || !isCounterReset(s.quoteCounterReset)) throw new UserFacingError(problem ?? "The running number is not set up yet.");
  const year = financialYear(new Date(`${quoteDate}T00:00:00`));
  const key = counterKey(s.quoteCounterScope, s.quoteCounterReset, deptCode, quoteDate, year);
  for (let i = 0; i < 50; i++) {
    const seq = await nextQuoteSeq(tx, key);
    const quoteNo = formatQuoteNumber(s.quoteNumberPattern, { prefix: s.quoteNumberPrefix, dept: deptCode, date: quoteDate, fy: year, seq });
    const [used] = await tx.select({ id: quotations.id }).from(quotations).where(eq(quotations.quoteNo, quoteNo)).limit(1);
    if (!used) return { quoteNo, fy: key, seq };
  }
  throw new UserFacingError("A free quotation number could not be found. Please check the number pattern in Settings > Quotations.");
}

/** "backdatedReason" is needed when the quotation is dated before today (a backdated change always has a reason). */
export async function createAcdriQuotation(db: DB, input: QuoteSheetInput, userId: string, backdatedReason?: string, today: string = todayInIndia()) {
  let backdated = "";
  if (input.quoteDate < today) {
    const why = cleanReason(backdatedReason);
    if (!why.ok) throw new UserFacingError("This quotation is dated in the past. " + why.message);
    backdated = ' Dated in the past. Reason: ' + why.reason;
  }
  await ensureQuoteDefaults(db);
  return db.transaction(async (tx) => {
    let lead: typeof leads.$inferSelect | undefined;
    if (input.leadId) {
      [lead] = await tx.select().from(leads).where(and(eq(leads.id, input.leadId), isNull(leads.deletedAt))).for("update");
      if (!lead) throw new UserFacingError("This enquiry could not be found. It may have been deleted.");
      const [stage] = await tx.select({ key: crmStages.key }).from(crmStages).where(eq(crmStages.id, lead.stageId));
      if (!stage?.key || !(QUOTE_STAGE_KEYS as readonly string[]).includes(stage.key)) throw new UserFacingError(STAGE_NOT_QUOTABLE);
      if (lead.companyId && lead.companyId !== input.companyId) throw new UserFacingError("This enquiry belongs to a different company.");
      const block = await quoteBlockOf(tx, lead);
      if (block) throw new UserFacingError(block.message);
    }
    const b = await buildContent(tx, input);
    const customerId = await ensureCustomerForCompany(tx, b.company.id);
    const [cust] = await tx.select().from(customers).where(eq(customers.id, customerId));
    const { quoteNo, fy, seq } = await takeQuoteNumber(tx, b.settings, input.deptCode, input.quoteDate);
    const [q] = await tx
      .insert(quotations)
      .values({ ...headerOf(b, input), quoteNo, fy, seq, customerId, customerSnapshot: snapshotOf(cust), status: "DRAFT" })
      .returning({ id: quotations.id, quoteNo: quotations.quoteNo });
    await tx.insert(quotationItems).values(itemRows(b.content, q.id));
    await tx.insert(quoteRevisions).values({ quotationId: q.id, kind: "ORIGINAL", no: 0, label: "Original", status: "APPLIED", reason: "First issue of the quotation.", snapshot: b.content, createdBy: userId });
    await reportActivity(tx, { area: AREA, action: "created", summary: `Created quotation ${q.quoteNo} (${moneyText(b.totals.totalPaise)}).${witnessNote(null, b)}${termsNote(null, b.content)}${backdated}`, entityType: QUOTE_ENTITY, entityId: q.id });

    let approvalRequestId: string | null = null;
    let needsAsk = false;
    if (b.deviations.length || b.specialPct != null) {
      const a = await rateApproval(tx, q.id, q.quoteNo, b, input.deptCode, userId, "A rate or discount on this quotation needs approval before it is sent.");
      approvalRequestId = a.requestId;
      needsAsk = a.needsAsk;
      await tx.update(quotations).set({ approvalState: needsAsk ? "TO_ASK" : "WAITING", approvalRequestId }).where(eq(quotations.id, q.id));
    }

    let movedTo: string | null = null;
    if (lead) {
      await logLeadEvent(tx, lead.id, "QUOTATION", `Quotation ${q.quoteNo} created`, { quotationId: q.id });
      await syncLeadValueFromQuotation(tx, q.id);
      const [set] = await tx.select({ to: settingsTable.quoteCreatedMoveToStageId }).from(settingsTable).where(eq(settingsTable.id, 1));
      const stages = await tx.select().from(crmStages).orderBy(asc(crmStages.sortOrder));
      const current = stages.find((s) => s.id === lead!.stageId);
      const target = set?.to ? stages.find((s) => s.id === set.to && s.type === "OPEN") : undefined;
      if (target && current?.type === "OPEN" && current.id !== target.id) {
        await moveLead(tx, lead.id, target.id, { message: `Moved from ${current.name} to ${target.name}: quotation ${q.quoteNo} created` });
        movedTo = target.name;
      }
    }
    return { id: q.id, quoteNo: q.quoteNo, movedTo, approvalRequestId, needsAsk };
  });
}

/**
 * Row 1 (a rate that differs from the authorised one, or a special discount) follows the approval table: it is asked for by the people
 * the table lists (the head of a department), not by whoever makes the quotation. When the person saving may ask, the request is raised
 * now. Otherwise nothing is raised yet: the quotation waits (approvalState "TO_ASK") and those people are told.
 */
async function rateApproval(tx: Tx, quotationId: string, quoteNo: string, b: Pick<Built, "deviations" | "specialPct">, deptCode: string, userId: string, reason: string): Promise<{ requestId: string | null; needsAsk: boolean }> {
  if (await mayAsk(tx, "quote_special_rate", userId)) {
    const req = await raiseFlow(tx, {
      ruleKey: "quote_special_rate",
      subjectKind: "quote_rate",
      subjectId: quotationId,
      subjectLabel: `Quotation ${quoteNo}`,
      link: `/quotations/${quotationId}`,
      deptCode,
      summary: approvalSummary(quoteNo, b),
      reason,
      payload: { deviations: b.deviations, specialPct: b.specialPct },
      requestedBy: userId,
    });
    return { requestId: req.id, needsAsk: false };
  }
  await tellAskers(tx, "quote_special_rate", deptCode, { title: "A quotation needs your request for approval", body: approvalSummary(quoteNo, b), link: `/quotations/${quotationId}`, key: `${quotationId}:toask:${Date.now()}` }, userId);
  return { requestId: null, needsAsk: true };
}

/** What is different on a saved quotation, for the request the head of the department makes later. */
async function deviationsOf(tx: Tx | DB, id: string): Promise<Pick<Built, "deviations" | "specialPct">> {
  const c = await contentOfQuotation(tx, id);
  // A line saved with no authorised rate needs approval when the department has a facility list (as buildContent decides).
  const listed = await tx.select({ id: quoteFacilities.id }).from(quoteFacilities).where(and(eq(quoteFacilities.deptCode, c.deptCode), eq(quoteFacilities.isActive, true))).limit(1);
  const needs = (l: QuoteContent["lines"][number]) => (l.pcsId ? belowVendorPrice(l, c.discountPct + (c.specialDiscountPct ?? 0)) : l.authorisedRatePaise != null ? l.ratePaise !== l.authorisedRatePaise : listed.length > 0);
  return {
    deviations: c.lines.filter(needs).map((l) => ({ facility: l.facility, ratePaise: l.ratePaise, authorisedPaise: l.pcsId ? (l.vendorPaise ?? null) : l.authorisedRatePaise, per: unitOf(l.unitCode).per, ...(l.pcsId ? { outsourced: true } : {}) })),
    specialPct: c.specialDiscountPct,
  };
}

/**
 * The head of the department (whoever the approval table lists for row 1) asks for the approval of a rate or discount that was left
 * waiting for them: on a draft quotation (also after an answer of "no"), or on a revision that changes the special discount.
 */
export async function askQuotationApproval(db: DB, id: string, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const q = await lockQuote(tx, id);
    const [rev] = await tx.select().from(quoteRevisions).where(and(eq(quoteRevisions.quotationId, id), eq(quoteRevisions.status, "TO_ASK"))).orderBy(desc(quoteRevisions.createdAt)).limit(1);
    if (rev) {
      const kindName = rev.kind === "SUPPLEMENTARY" ? "supplementary quotation" : rev.kind === "AMENDMENT" ? "amendment" : "revision";
      const flow = await raiseFlow(tx, {
        ruleKey: "quote_special_rate",
        subjectKind: "quote_revision",
        subjectId: rev.id,
        subjectLabel: `Quotation ${q.quoteNo} ${rev.label}`,
        link: `/quotations/${id}`,
        deptCode: rev.snapshot.deptCode,
        summary: `${kindName[0].toUpperCase()}${kindName.slice(1)} ${rev.label} of quotation ${q.quoteNo}: a special discount`,
        reason: why.reason,
        payload: { quotationId: id, revisionId: rev.id },
        requestedBy: userId,
      });
      await tx.update(quoteRevisions).set({ status: "WAITING", requestId: flow.id }).where(eq(quoteRevisions.id, rev.id));
      return { id: flow.id };
    }
    if (q.status !== "DRAFT" || (q.approvalState !== "TO_ASK" && q.approvalState !== "REJECTED")) throw new UserFacingError("Nothing on this quotation is waiting for a request for approval.");
    const d = await deviationsOf(tx, id);
    const flow = await raiseFlow(tx, {
      ruleKey: "quote_special_rate",
      subjectKind: "quote_rate",
      subjectId: id,
      subjectLabel: `Quotation ${q.quoteNo}`,
      link: `/quotations/${id}`,
      deptCode: q.deptCode,
      summary: approvalSummary(q.quoteNo, d),
      reason: why.reason,
      payload: { deviations: d.deviations, specialPct: d.specialPct },
      requestedBy: userId,
    });
    await tx.update(quotations).set({ approvalState: "WAITING", approvalRequestId: flow.id }).where(eq(quotations.id, id));
    return { id: flow.id };
  });
}

// ---- Edit a draft (with a reason) -------------------------------------------------------------------------------------------------------

async function lockQuote(tx: Tx, id: string) {
  const [q] = await tx.select().from(quotations).where(and(eq(quotations.id, id), isNull(quotations.deletedAt))).for("update");
  if (!q || q.layout !== "ACDRI") throw new UserFacingError("This quotation could not be found.");
  if (q.cancelledAt) throw new UserFacingError("This quotation was cancelled. Its number is kept and never used again.");
  return q;
}

/** Changes a quotation that has not been sent yet. Once it is sent, changes are revisions (reviseAcdriQuotation). */
export async function updateAcdriQuotation(db: DB, id: string, input: QuoteSheetInput, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const q = await lockQuote(tx, id);
    if (q.status !== "DRAFT") throw new UserFacingError("This quotation has been sent. Make a revision instead, so the earlier version is kept.");
    if (q.approvalState === "WAITING") throw new UserFacingError("This quotation is waiting for approval. Withdraw the request first, or wait for the answer.");
    const priorContent = await contentOfQuotation(tx, id);
    const before = priorContent.witness ?? null;
    const b = await buildContent(tx, { ...input, leadId: q.leadId }, { witness: before, lines: priorContent.lines, rateKind: priorContent.rateKind ?? null });
    const [cust] = await tx.select().from(customers).where(eq(customers.id, q.customerId));
    await tx.update(quotations).set({ ...headerOf(b, { leadId: undefined }), customerSnapshot: snapshotOf(cust), approvalState: "NONE", approvalRequestId: null }).where(eq(quotations.id, id));
    await replaceItems(tx, id, b.content);
    // The first snapshot stays what was first issued; edits of a draft are in the history with their reasons.
    await reportActivity(tx, { area: AREA, action: "changed", summary: withReason(`Changed quotation ${q.quoteNo} (${moneyText(b.totals.totalPaise)}).${witnessNote(before, b)}${termsNote(q, b.content)}`, why.reason), entityType: QUOTE_ENTITY, entityId: id });
    let approvalRequestId: string | null = null;
    let needsAsk = false;
    if (b.deviations.length || b.specialPct != null) {
      const a = await rateApproval(tx, id, q.quoteNo, b, input.deptCode, userId, why.reason);
      approvalRequestId = a.requestId;
      needsAsk = a.needsAsk;
      await tx.update(quotations).set({ approvalState: needsAsk ? "TO_ASK" : "WAITING", approvalRequestId }).where(eq(quotations.id, id));
    }
    if (q.leadId) await syncLeadValueFromQuotation(tx, id);
    return { id, quoteNo: q.quoteNo, approvalRequestId, needsAsk };
  });
}

// ---- Revisions, amendments and supplementary quotations -------------------------------------------------------------------------

export type RevisionKind = "REVISION" | "AMENDMENT" | "SUPPLEMENTARY";

export interface RevisionExtras {
  kind: RevisionKind;
  reason: string;
  /** An email the customer sent about it that is already logged on the enquiry. */
  emailId?: string | null;
  /** The customer's email as a file (drag and drop), and the customer's revised PO (Issue #32). */
  emailFileId?: string | null;
  poFileId?: string | null;
}

/**
 * A file attached to a revision must be an uploaded CRM file (what the drag-and-drop box makes) and must not be a company's NDA or
 * certificate: those have their own, narrower rule for who may open them (lib/file-access.ts), and a revision must not be a way round it.
 */
async function checkRevisionFile(tx: Tx, fileId: string | null | undefined, what: string): Promise<string | null> {
  if (!fileId) return null;
  const [f] = await tx.select({ id: files.id, kind: files.kind }).from(files).where(eq(files.id, fileId));
  if (!f || f.kind !== "CRM") throw new UserFacingError(`${what} could not be found. Please upload it again.`);
  const [cert] = await tx.select({ id: crmCertificates.id }).from(crmCertificates).where(eq(crmCertificates.fileId, fileId)).limit(1);
  const [nda] = await tx.select({ id: crmNdas.id }).from(crmNdas).where(eq(crmNdas.fileId, fileId)).limit(1);
  if (cert || nda) throw new UserFacingError(`${what} cannot be a company's NDA or certificate file. Please upload it again.`);
  return f.id;
}

/**
 * A revision or amendment of a sent quotation, or a supplementary quotation. It needs approval (table rows 2 and 3) only when a rate
 * is below the approved rate, a facility with no list rate is added, or the payment terms change; a special discount always goes to the MD (row 1).
 */
export async function reviseAcdriQuotation(db: DB, id: string, input: QuoteSheetInput, userId: string, extra: RevisionExtras) {
  const why = cleanReason(extra.reason);
  if (!why.ok) throw new UserFacingError(why.message);
  await ensureQuoteDefaults(db);
  return db.transaction(async (tx) => {
    const q = await lockQuote(tx, id);
    const supplementary = extra.kind === "SUPPLEMENTARY";
    if (q.status === "DRAFT") throw new UserFacingError("This quotation has not been sent yet. Change it directly instead of making a revision.");
    if (supplementary ? q.status !== "ACCEPTED" && q.status !== "SENT" : false) throw new UserFacingError("A supplementary quotation is made for a quotation that was sent.");
    if (!supplementary) {
      const t = await tx.select({ id: tickets.id }).from(tickets).where(eq(tickets.quotationId, id)).limit(1);
      if (t.length) throw new UserFacingError("Work has already started on this quotation. Make a supplementary quotation instead.");
      const [waiting] = await tx.select({ id: quoteRevisions.id }).from(quoteRevisions).where(and(eq(quoteRevisions.quotationId, id), inArray(quoteRevisions.status, [...REVISION_OPEN]), inArray(quoteRevisions.kind, [...REVISION_CHANGES])));
      if (waiting) throw new UserFacingError("A revision of this quotation is already waiting for approval.");
    }
    const current = await contentOfQuotation(tx, id);
    const b = await buildContent(tx, { ...input, leadId: q.leadId }, { witness: current.witness ?? null, lines: current.lines, rateKind: current.rateKind ?? null });
    const termsChanged = (current.paymentTermId ?? null) !== (b.content.paymentTermId ?? null) || (!b.content.paymentTermId && current.paymentTermsText !== b.content.paymentTermsText);
    const rateApproval = b.specialPct != null && b.specialPct !== (current.specialDiscountPct ?? null);
    // "Below the approved rate": the live quotation only ever holds rates that were approved (or authorised), so a facility already on it
    // is compared with the rate it has now; a facility that is new to it is compared with the authorised rate. A revision that keeps an
    // already approved rate does not ask for approval again.
    const belowApproved = b.content.lines.some((l) => {
      if (l.pcsId) return outsourcedNeedsApproval(l, b.content.discountPct + (b.content.specialDiscountPct ?? 0), current.lines, current.discountPct + (current.specialDiscountPct ?? 0));
      const live = current.lines.filter((x) => !x.pcsId && sameFacility(x.facility, l.facility)).map((x) => x.ratePaise);
      const base = live.length ? Math.min(...live) : l.authorisedRatePaise;
      return base != null && l.ratePaise < base;
    });
    // A facility with no list rate, or not on the list, that is new to the quotation: nothing has approved its typed rate yet (Issue #113).
    const noListRate = b.deviations.some((d) => d.authorisedPaise == null && !current.lines.some((x) => sameFacility(x.facility, d.facility)));
    const needsApproval = rateApproval || belowApproved || noListRate || termsChanged;
    // A special discount is row 1: asked by the head of the department. Rows 2 and 3 stay with the person who revises.
    const askAllowed = rateApproval ? await mayAsk(tx, "quote_special_rate", userId) : true;

    const group = supplementary ? ["SUPPLEMENTARY"] : ["REVISION", "AMENDMENT"];
    const [last] = await tx.select({ no: sql<number>`coalesce(max(${quoteRevisions.no}), 0)::int` }).from(quoteRevisions).where(and(eq(quoteRevisions.quotationId, id), inArray(quoteRevisions.kind, group)));
    const no = (last?.no ?? 0) + 1;
    const label = revisionLabel(extra.kind, no);
    const emailFileId = await checkRevisionFile(tx, extra.emailFileId, "The customer's email file");
    const poFileId = await checkRevisionFile(tx, extra.poFileId, "The revised PO");
    const [rev] = await tx
      .insert(quoteRevisions)
      .values({ quotationId: id, kind: extra.kind, no, label, status: needsApproval ? (rateApproval && !askAllowed ? "TO_ASK" : "WAITING") : "APPLIED", reason: why.reason, snapshot: b.content, emailId: extra.emailId ?? null, emailFileId, poFileId, createdBy: userId })
      .returning();
    const kindName = supplementary ? "supplementary quotation" : extra.kind === "AMENDMENT" ? "amendment" : "revision";
    await reportActivity(tx, { area: AREA, action: "revised", summary: withReason(`${label}: ${kindName} of quotation ${q.quoteNo} (${moneyText(b.totals.totalPaise)}).${witnessNote(current.witness ?? null, b)}${termsNote(current, b.content)}`, why.reason), entityType: QUOTE_ENTITY, entityId: id });

    if (!supplementary && q.leadId) await backToQuotationStage(tx, q.leadId, `${q.quoteNo} ${label}`);
    if (needsApproval && !askAllowed) {
      await tellAskers(tx, "quote_special_rate", b.content.deptCode, { title: "A revision needs your request for approval", body: `${label} of quotation ${q.quoteNo}: a special discount`, link: `/quotations/${id}`, key: `${rev.id}:toask` }, userId);
      return { id, quoteNo: q.quoteNo, label, applied: false, requestId: null as string | null, needsAsk: true };
    }
    if (needsApproval) {
      const what = [rateApproval ? "a special discount" : null, belowApproved ? "a rate below the approved rate" : null, noListRate ? "a typed rate for a facility with no list rate, or not on the department's list" : null, termsChanged ? "changed payment terms" : null].filter(Boolean).join(", ");
      const flow = await raiseFlow(tx, {
        ruleKey: rateApproval ? "quote_special_rate" : supplementary ? "quote_supplementary" : "quote_revision",
        subjectKind: "quote_revision",
        subjectId: rev.id,
        subjectLabel: `Quotation ${q.quoteNo} ${label}`,
        link: `/quotations/${id}`,
        deptCode: b.content.deptCode,
        summary: `${kindName[0].toUpperCase()}${kindName.slice(1)} ${label} of quotation ${q.quoteNo}: ${what}`,
        reason: why.reason,
        payload: { quotationId: id, revisionId: rev.id },
        requestedBy: userId,
        checkRequester: rateApproval ? undefined : false,
      });
      await tx.update(quoteRevisions).set({ requestId: flow.id }).where(eq(quoteRevisions.id, rev.id));
      return { id, quoteNo: q.quoteNo, label, applied: false, requestId: flow.id as string | null, needsAsk: false };
    }
    if (!supplementary) await applyRevision(tx, rev.id);
    return { id, quoteNo: q.quoteNo, label, applied: true, requestId: null as string | null, needsAsk: false };
  });
}

/**
 * A revision puts the enquiry back at the Quotation step, from the steps between it and the customer's PO (Approvals to ERP Quotation). An enquiry that is
 * won, lost, or already past those steps stays where it is, and a stage that asks questions first never stops the revision.
 */
async function backToQuotationStage(tx: Tx, leadId: string, what: string) {
  const [lead] = await tx.select({ stageId: leads.stageId }).from(leads).where(and(eq(leads.id, leadId), isNull(leads.deletedAt)));
  const stages = await tx.select().from(crmStages);
  const now = stages.find((s) => s.id === lead?.stageId);
  const to = stages.find((s) => s.key === "quotation" && s.type === "OPEN");
  if (!now || !to || now.type !== "OPEN" || now.id === to.id || now.sortOrder < to.sortOrder || !(QUOTE_STAGE_KEYS as readonly string[]).includes(now.key ?? "")) return;
  try {
    await moveLead(tx, leadId, to.id, { message: `Moved back from ${now.name} to ${to.name}: quotation ${what} is being revised` });
  } catch (e) {
    if (!(e instanceof UserFacingError)) throw e;
  }
}

/** Makes an approved (or approval-free) revision the live content of the quotation. */
export async function applyRevision(tx: Tx, revisionId: string) {
  const [rev] = await tx.select().from(quoteRevisions).where(eq(quoteRevisions.id, revisionId)).for("update");
  if (!rev) return;
  if (rev.kind === "SUPPLEMENTARY") {
    await tx.update(quoteRevisions).set({ status: "APPLIED" }).where(eq(quoteRevisions.id, revisionId));
    return;
  }
  const [q] = await tx.select().from(quotations).where(eq(quotations.id, rev.quotationId));
  if (!q) return;
  const c = rev.snapshot;
  const totals = sheetTotals(c.lines, c.discountPct, c.specialDiscountPct, c.taxRate != null ? Number(c.taxRate) : null, c.witness ?? null, halvesMode(c));
  const split = splitTax(totals.taxPaise, c.taxMode);
  await tx
    .update(quotations)
    .set({
      ...(c.taxMode !== undefined ? { cgst: money(split.cgstPaise), sgst: money(split.sgstPaise), igst: money(split.igstPaise) } : {}),
      subject: c.subject,
      quoteDate: c.quoteDate,
      validUntil: c.validUntil,
      subtotal: money(totals.subtotalPaise),
      discountTotal: money(totals.discountPaise),
      witnessPct: c.witness ? String(c.witness.pct) : null,
      witnessBase: c.witness ? c.witness.base : null,
      witnessCharge: money(totals.witnessPaise),
      taxableValue: money(totals.taxablePaise),
      taxTotal: money(totals.taxPaise),
      grandTotal: money(totals.totalPaise),
      memberDiscountPct: String(c.discountPct),
      gstPct: String(c.taxRate ?? 0),
      terms: c.terms,
      termsOverridden: c.termsOverridden,
      deptCode: c.deptCode,
      sacCode: c.sacCode,
      leadTimeDays: c.leadTimeDays,
      taxRate: c.taxRate,
      rateKind: c.rateKind ?? null,
      companySnapshot: c.company,
      contactId: c.contactId,
      kindAttention: c.kindAttention || null,
      contactDetails: c.contactDetails || null,
      contactEmail: c.contactEmail || null,
      refEmailSubject: c.refEmailSubject || null,
      refEmailDate: c.refEmailDate,
      paymentTermId: c.paymentTermId,
      paymentTermsText: c.paymentTermsText || null,
      discountKinds: c.discountKinds,
      specialDiscountPct: c.specialDiscountPct != null ? String(c.specialDiscountPct) : null,
      revLabel: rev.label,
      revisionNo: rev.no,
    })
    .where(eq(quotations.id, q.id));
  await replaceItems(tx, q.id, c);
  await tx.update(quoteRevisions).set({ status: "APPLIED" }).where(eq(quoteRevisions.id, revisionId));
  if (q.leadId) await syncLeadValueFromQuotation(tx, q.id);
}

// ---- Status, cancel, negotiation ----------------------------------------------------------------------------------------------------

export type AcdriStatus = "DRAFT" | "SENT" | "ACCEPTED" | "REJECTED";

export async function setAcdriStatus(db: DB, id: string, to: AcdriStatus, userId: string, reason?: string) {
  return db.transaction(async (tx) => {
    const q = await lockQuote(tx, id);
    if (q.status === to) return { quoteNo: q.quoteNo };
    if (to === "SENT") {
      if (q.approvalState === "WAITING") throw new UserFacingError("This quotation is waiting for approval. It can be sent once it is approved.");
      if (q.approvalState === "TO_ASK") throw new UserFacingError("A rate or discount on this quotation needs approval first. The head of the department asks for it on this page.");
      if (q.approvalState === "REJECTED") throw new UserFacingError("The approval for this quotation was not given. Change the rates, or ask for approval again.");
      if (!q.paymentTermId && !q.paymentTermsText?.trim()) throw new UserFacingError("Please choose the payment terms before sending the quotation.");
      if (q.status !== "DRAFT") throw new UserFacingError("Only a draft can be sent.");
    }
    if ((to === "ACCEPTED" || to === "REJECTED") && q.status !== "SENT") throw new UserFacingError("Only a quotation that was sent can be marked accepted or rejected.");
    if (to === "ACCEPTED") {
      // The revision would change the price after the customer said yes, so it is decided first. A supplementary quotation is kept beside this one.
      const [open] = await tx.select({ label: quoteRevisions.label }).from(quoteRevisions).where(and(eq(quoteRevisions.quotationId, id), inArray(quoteRevisions.status, [...REVISION_OPEN]), inArray(quoteRevisions.kind, [...REVISION_CHANGES])));
      if (open) throw new UserFacingError(acceptBlockedText(open.label));
    }
    if (to === "DRAFT") throw new UserFacingError("A sent quotation cannot go back to a draft. Make a revision instead.");
    let note = "";
    if (to === "REJECTED" || to === "ACCEPTED") {
      const why = cleanReason(reason);
      if (!why.ok) throw new UserFacingError(why.message);
      note = why.reason;
    }
    await tx.update(quotations).set({ status: to, ...(to === "SENT" ? { sentOn: todayInIndia(), followUpRemindedOn: null } : {}) }).where(eq(quotations.id, id));
    const verb = to === "SENT" ? "sent to the customer" : to.toLowerCase();
    await reportActivity(tx, { area: AREA, action: "status", summary: note ? withReason(`Quotation ${q.quoteNo} marked ${verb}.`, note) : `Quotation ${q.quoteNo} marked ${verb}.`, entityType: QUOTE_ENTITY, entityId: id });
    if (q.leadId) await logLeadEvent(tx, q.leadId, "QUOTATION", `Quotation ${q.quoteNo} ${verb}${note ? `: ${note}` : ""}`, { quotationId: id });
    // A project already open for this enquiry takes the accepted quotation's number as its reference (Module 5).
    if (to === "ACCEPTED" && q.leadId) await linkAcceptedQuotation(tx, q.leadId, id, q.quoteNo, userId);
    return { quoteNo: q.quoteNo, by: await personName(tx, userId) };
  });
}

export async function cancelAcdriQuotation(db: DB, id: string, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const q = await lockQuote(tx, id);
    const t = await tx.select({ id: tickets.id }).from(tickets).where(eq(tickets.quotationId, id)).limit(1);
    if (t.length) throw new UserFacingError("Work has started on this quotation, so it cannot be cancelled here.");
    await tx.update(quotations).set({ cancelledAt: new Date(), cancelReason: why.reason }).where(eq(quotations.id, id));
    await reportActivity(tx, { area: AREA, action: "cancelled", summary: withReason(`Cancelled quotation ${q.quoteNo}. Its number is kept and will not be used again.`, why.reason), entityType: QUOTE_ENTITY, entityId: id });
    if (q.leadId) await logLeadEvent(tx, q.leadId, "QUOTATION", `Quotation ${q.quoteNo} cancelled: ${why.reason}`, { quotationId: id });
    void userId;
    return { quoteNo: q.quoteNo };
  });
}

export async function addNegotiation(db: DB, quotationId: string, input: { heldOn: string; note: string; emailId?: string | null }, userId: string) {
  if (!dateOk(input.heldOn)) throw new UserFacingError("Please choose the date.");
  const note = input.note.replace(/\s+/g, " ").trim();
  if (note.length < 3) throw new UserFacingError("Please write what was discussed.");
  if (note.length > 2000) throw new UserFacingError("Please keep the note under 2,000 characters.");
  return db.transaction(async (tx) => {
    const [q] = await tx.select().from(quotations).where(and(eq(quotations.id, quotationId), isNull(quotations.deletedAt)));
    if (!q) throw new UserFacingError("This quotation could not be found.");
    const [last] = await tx.select({ n: sql<number>`coalesce(max(${quoteNegotiations.roundNo}), 0)::int` }).from(quoteNegotiations).where(eq(quoteNegotiations.quotationId, quotationId));
    const roundNo = (last?.n ?? 0) + 1;
    const [row] = await tx.insert(quoteNegotiations).values({ quotationId, leadId: q.leadId, roundNo, heldOn: input.heldOn, note, emailId: input.emailId ?? null, createdBy: userId }).returning();
    await reportActivity(tx, { area: AREA, action: "negotiation", summary: `Negotiation round ${roundNo} recorded on quotation ${q.quoteNo}: ${note}`, entityType: QUOTE_ENTITY, entityId: quotationId });
    if (q.leadId) await logLeadEvent(tx, q.leadId, "NEGOTIATION", `Negotiation round ${roundNo} on quotation ${q.quoteNo}: ${note}`, { quotationId });
    return row;
  });
}

export async function addCompanyIssue(db: DB, companyId: string, note: string, userId: string) {
  const text = note.replace(/\s+/g, " ").trim();
  if (text.length < 5) throw new UserFacingError("Please write the issue in a few words.");
  if (text.length > 1000) throw new UserFacingError("Please keep the note under 1,000 characters.");
  const [c] = await db.select({ name: crmCompanies.name }).from(crmCompanies).where(eq(crmCompanies.id, companyId));
  if (!c) throw new UserFacingError("This company could not be found.");
  await db.insert(companyIssues).values({ companyId, note: text, createdBy: userId });
  await reportActivity(db, { area: AREA, action: "issue", summary: `Issue noted for ${c.name}: ${text}`, entityType: "crm_company", entityId: companyId });
}
