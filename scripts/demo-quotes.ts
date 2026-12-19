/**
 * Demo data for Quotations (Module 4): facility lists (no rates: ACDRI has not given them), a customer rate card, a special rate and a
 * rate contract waiting for approval, two quotations on ACDRI's sheet (one sent and revised with a negotiation round, one whose different rate
 * waits for the head of the department to ask for approval), a Test Request Form with its outbox email, a past issue and a red flag. Every company and person here is made up.
 * Run from loadModuleDemos (scripts/demo-modules.ts), after the CRM demo. Safe to run again: it only adds what is missing.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { DB } from "../db/client";
import { raiseFlow } from "../db/flow-writer";
import { loadDirectory } from "../db/org-writer";
import "../db/flow-hooks";
import { addCompanyIssue, addNegotiation, createAcdriQuotation, ensureQuoteDefaults, reviseAcdriQuotation, setAcdriStatus, type QuoteSheetInput } from "../db/quote-acdri-writer";
import { buildTrf, markTrf } from "../db/trf-writer";
import * as s from "../db/schema";
import { addDays, todayInIndia } from "../lib/tickets";

const FACILITIES: Record<string, string[]> = {
  RPT: ["SLA printer", "SLS printer", "FDM printer"],
  PPF: ["5-axis machining centre", "3-axis machining centre", "Wire EDM"],
  ENV: ["Salt spray chamber", "Thermal shock chamber", "Dust and water ingress chamber", "Xenon weathering chamber", "High-low temperature chamber"],
  RPL: ["Universal testing machine", "Hardness tester", "FTIR spectrometer", "Compression set apparatus"],
  MET: ["CMM (bridge type)", "Optical profile projector"],
  EV: ["Battery vibration rig", "Cell cycler"],
};

const ENV_TERMS = `1) Lead time: {lead_time}.
2) Samples must reach the laboratory with the Test Request Form, with the test standard and the number of samples written on it.
3) Tax: {tax}.
4) Payment terms: {payment_terms}.
5) Cheques and drafts in favour of {cheque_payee}.
6) Results are given only for the samples tested.`;

async function userId(db: DB, name: string): Promise<string | null> {
  const [u] = await db.select({ id: s.appUsers.id }).from(s.appUsers).where(eq(s.appUsers.fullName, name));
  return u?.id ?? null;
}
async function companyId(db: DB, name: string) {
  const [c] = await db.select({ id: s.crmCompanies.id }).from(s.crmCompanies).where(and(eq(s.crmCompanies.name, name), isNull(s.crmCompanies.deletedAt)));
  return c?.id ?? null;
}
async function leadId(db: DB, leadNo: string) {
  const [l] = await db.select({ id: s.leads.id }).from(s.leads).where(eq(s.leads.leadNo, leadNo));
  return l?.id ?? null;
}

export async function loadQuotesDemo(db: DB, log: (m: string) => void) {
  await ensureQuoteDefaults(db);
  const [exists] = await db.select({ id: s.quoteFacilities.id }).from(s.quoteFacilities).limit(1);
  if (exists) return void log("Quotations demo data already there");

  const neha = await userId(db, "Neha Kulkarni");
  if (!neha) return void log("Quotations demo skipped: the demo users are missing");
  const today = todayInIndia();

  // The sheet's header and footer are made-up text; the SAC code, tax rate, lead time, discount values and facility rates stay empty
  // until ACDRI gives them (Settings > Quotations).
  await db
    .update(s.settings)
    .set({
      quoteNumberPrefix: "ACDRI",
      // A DEMO choice so the demo quotations can be numbered. A real database leaves both empty until ACDRI decides (Settings > Quotations).
      quoteCounterScope: "INSTITUTE",
      quoteCounterReset: "YEAR",
      quoteIsoLine: "An ISO certified testing institute (demo text)",
      quoteLetterhead: "Demo Address Line, Pune 411000\nPhone: 020 0000 0000, email: info@institute.example",
      quoteWebsite: "www.institute.example",
      quoteRegisteredOffice: "Demo Address Line, Pune 411000",
      quoteCin: "U00000MH0000XXX000000",
      quoteChequePayee: "the Institute (demo)",
      trfTerms: "The information on this form is kept confidential. Samples are returned only when asked for here.",
    })
    .where(eq(s.settings.id, 1));
  for (const [dept, names] of Object.entries(FACILITIES)) {
    for (const [i, name] of names.entries()) await db.insert(s.quoteFacilities).values({ deptCode: dept, name, ratePerHour: null, sortOrder: i }).onConflictDoNothing();
  }
  await db.insert(s.quoteDeptSettings).values({ deptCode: "ENV", terms: ENV_TERMS, trfIntro: "Environmental tests: please send the samples with their fixtures.", trfExtraQuestions: "Test standard and class, if any\nDuration of the test in hours" }).onConflictDoNothing();
  await db.insert(s.quoteDeptSettings).values({ deptCode: "RPL", terms: null, trfIntro: "Rubber and polymer tests: please state the compound and the batch.", trfExtraQuestions: "Conditioning needed before testing" }).onConflictDoNothing();

  const lights = await companyId(db, "Demo Auto Lights Pvt Ltd");
  const westernLead = await leadId(db, "DMC/EN/2026-27/0007");
  const lightsLead = await leadId(db, "DMC/EN/2026-27/0021");
  const [western] = westernLead ? await db.select({ c: s.leads.companyId }).from(s.leads).where(eq(s.leads.id, westernLead)) : [];
  const [terms] = await db.select({ id: s.crmPaymentTerms.id }).from(s.crmPaymentTerms).orderBy(s.crmPaymentTerms.sortOrder).limit(1);
  if (!lights || !lightsLead) return void log("Quotations demo skipped: the demo companies are missing");

  // A customer rate card (valid for a year) and a special rate and a contract waiting for approval.
  await db.insert(s.quoteRates).values({ companyId: lights, kind: "CARD", deptCode: "ENV", facility: "Salt spray chamber", ratePerHour: "450.00", validFrom: addDays(today, -30), validTo: addDays(today, 335), note: "Agreed at the yearly review (demo)", status: "ACTIVE", createdBy: neha });
  if (western?.c) {
    await db.insert(s.quoteRates).values({ companyId: western.c, kind: "CARD", deptCode: "ENV", facility: "Thermal shock chamber", ratePerHour: "900.00", validFrom: addDays(today, -60), validTo: null, note: "Rate card (demo)", status: "ACTIVE", createdBy: neha });
  }
  const pune = await companyId(db, "Demo Precision Moulds Pvt Ltd");
  // A special rate (row 1) and a rate contract (row 17) are asked for by the people the approval table lists (Level 4, a head of department);
  // if the demo has none, the quotation person asks (the table check is skipped for the demo only).
  const dir = await loadDirectory(db);
  const level4 = dir.levelHolders.get(4) ?? []; // row 1 is asked by Level 4 (HOD)
  const hod = level4.find((id) => dir.heads.get("RPL")?.includes(id)) ?? level4[0] ?? null;
  if (pune) {
    const [r] = await db.insert(s.quoteRates).values({ companyId: pune, kind: "SPECIAL", deptCode: "RPL", facility: "Universal testing machine", ratePerHour: "380.00", validFrom: today, validTo: addDays(today, 180), note: "For the new moulds programme (demo)", status: "WAITING", createdBy: neha }).returning({ id: s.quoteRates.id });
    const req = await raiseFlow(db, { ruleKey: "quote_special_rate", subjectKind: "quote_special", subjectId: r.id, subjectLabel: "Special rate for Demo Precision Moulds Pvt Ltd", link: "/quotations/rates", deptCode: "RPL", summary: "Special rate for Demo Precision Moulds Pvt Ltd: Universal testing machine at Rs 380.00 per hour", reason: "A large order of tests is expected over the next six months.", requestedBy: hod ?? neha, checkRequester: hod ? undefined : false });
    await db.update(s.quoteRates).set({ requestId: req.id }).where(eq(s.quoteRates.id, r.id));
    const [c] = await db.insert(s.quoteRateContracts).values({ companyId: pune, title: "Annual testing contract (demo)", validFrom: today, validTo: addDays(today, 365), note: "Rates as in the attached sheet (demo)", status: "WAITING", createdBy: hod ?? neha }).returning({ id: s.quoteRateContracts.id });
    const creq = await raiseFlow(db, { ruleKey: "rate_contract", subjectKind: "rate_contract", subjectId: c.id, subjectLabel: "Rate contract: Annual testing contract (demo)", link: "/quotations/rates", summary: 'Rate contract "Annual testing contract (demo)" with Demo Precision Moulds Pvt Ltd', reason: "The customer asked for fixed rates for a year.", requestedBy: hod ?? neha, checkRequester: hod ? undefined : false });
    await db.update(s.quoteRateContracts).set({ requestId: creq.id }).where(eq(s.quoteRateContracts.id, c.id));
  }

  const sheet = async (lead: string, company: string, dept: string, subject: string, lines: QuoteSheetInput["lines"], extra: Partial<QuoteSheetInput> = {}): Promise<QuoteSheetInput> => {
    const [contact] = await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, company), isNull(s.crmContacts.deletedAt))).limit(1);
    const [phone] = contact ? await db.select().from(s.crmContactPhones).where(eq(s.crmContactPhones.contactId, contact.id)).limit(1) : [];
    const [mail] = contact ? await db.select().from(s.crmContactEmails).where(eq(s.crmContactEmails.contactId, contact.id)).limit(1) : [];
    return {
      leadId: lead,
      companyId: company,
      contactId: contact?.id ?? null,
      deptCode: dept,
      subject,
      quoteDate: today,
      validUntil: addDays(today, 30),
      sacCode: "",
      leadTimeDays: null,
      kindAttention: contact?.name ?? "",
      contactDetails: phone?.number ?? "",
      contactEmail: mail?.email ?? "",
      refEmailSubject: `Enquiry: ${subject}`,
      refEmailDate: addDays(today, -6),
      lines,
      discountKinds: [],
      specialDiscountPct: null,
      paymentTermId: terms?.id ?? null,
      terms: ENV_TERMS.replace("{lead_time}", "to be confirmed").replace("{tax}", "as applicable").replace("{payment_terms}", "as agreed").replace("{cheque_payee}", "the Institute (demo)"),
      termsOverridden: false,
      ...extra,
    };
  };

  // 1) Demo Auto Lights: a quotation at the rate card, sent, then revised, with a negotiation round and a Test Request Form.
  const lightsInput = await sheet(lightsLead, lights, "ENV", "Environmental and tensile tests for a new tail-lamp housing", [
    { testDetails: "Salt spray test, 96 hours, 12 housings", facility: "Salt spray chamber", ratePaise: 45000, hours: 96 },
    { testDetails: "Thermal shock, 50 cycles", facility: "Thermal shock chamber", ratePaise: 90000, hours: 20 },
  ], { discountKinds: ["MCCIA"] });
  const q1 = await createAcdriQuotation(db, lightsInput, neha);
  await setAcdriStatus(db, q1.id, "SENT", neha);
  await reviseAcdriQuotation(db, q1.id, { ...lightsInput, lines: [{ ...lightsInput.lines[0], hours: 72 }, lightsInput.lines[1]] }, neha, { kind: "REVISION", reason: "The customer asked for 72 hours of salt spray instead of 96." });
  await addNegotiation(db, q1.id, { heldOn: addDays(today, -1), note: "The customer asked for a lower rate on the thermal shock test; we held the rate card rate." }, neha);
  await buildTrf(db, lightsLead, neha).catch((e) => log(`TRF demo: ${e instanceof Error ? e.message : e}`));
  await markTrf(db, lightsLead, "SENT", addDays(today, -3), neha).catch(() => undefined);

  // 2) Western Drive: a rate that differs from the rate card. The quotation person cannot ask for approval (row 1 is asked by the head of
  // the department), so it shows "Approval not asked yet" and the head of the department asks for it on the quotation page.
  if (westernLead && western?.c) {
    const wInput = await sheet(westernLead, western.c, "ENV", "Thermal shock and UTM tests for mounts", [{ testDetails: "Thermal shock, 100 cycles, 6 mounts", facility: "Thermal shock chamber", ratePaise: 80000, hours: 40 }]);
    await createAcdriQuotation(db, wInput, neha);
  }

  // A past issue, and a red flag on a customer (made up).
  await addCompanyIssue(db, lights, "A cheque for an earlier job came back once and was paid again the next week (demo note).", neha).catch(() => undefined);
  const sunrise = await companyId(db, "Sunrise Plastics");
  if (sunrise) {
    await addCompanyIssue(db, sunrise, "Two cheques for earlier jobs bounced (demo note).", neha).catch(() => undefined);
    await db.update(s.crmCompanies).set({ redFlag: true, redFlagReason: "Two cheques bounced on earlier jobs (demo).", redFlagAt: new Date() }).where(eq(s.crmCompanies.id, sunrise));
  }
  log("Quotations demo data added");
}
