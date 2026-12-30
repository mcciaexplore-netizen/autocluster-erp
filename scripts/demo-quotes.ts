/**
 * Demo data for Quotations (Module 4): facility lists (no rates: ACDRI has not given them), a customer rate card, a special rate and a
 * rate contract waiting for approval, two quotations on ACDRI's sheet (one sent and revised with a negotiation round, one whose different rate
 * waits for the head of the department to ask for approval), a Test Request Form with its outbox email, a past issue and a red flag. Every company and person here is made up.
 * Run from loadModuleDemos (scripts/demo-modules.ts), after the CRM demo.
 *
 * Safe to run again (see scripts/demo-kit.ts). The demo companies and the two enquiries are found by NAME (a company by its demo name,
 * an enquiry by its title), never by an enquiry number: a database loaded earlier numbers its enquiries
 * differently (ACDRI/EN/... instead of DMC/EN/...), which is why the old lookup found nothing there and skipped. Each quotation, rate and
 * note is added only when it is missing; settings are filled only while empty; nothing it did not make is changed.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { raiseFlow } from "../db/flow-writer";
import { loadDirectory } from "../db/org-writer";
import "../db/flow-hooks";
import { addCompanyIssue, addNegotiation, createAcdriQuotation, ensureQuoteDefaults, reviseAcdriQuotation, setAcdriStatus, type QuoteSheetInput } from "../db/quote-acdri-writer";
import { buildTrf, markTrf } from "../db/trf-writer";
import * as s from "../db/schema";
import { addDays, todayInIndia } from "../lib/tickets";
import { DemoRun, runFor } from "./demo-kit";
import { DEMO_LEAD_LIGHTS } from "./demo-crm3";

/** The enquiry of Western Drive that the CRM demo makes (scripts/demo-crm.ts). */
const DEMO_LEAD_WESTERN = "Thermal shock and UTM tests for mounts";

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
/** A company by its demo name. */
async function companyId(db: DB, name: string) {
  const [c] = await db.select({ id: s.crmCompanies.id }).from(s.crmCompanies).where(and(eq(s.crmCompanies.name, name), isNull(s.crmCompanies.deletedAt)));
  return c?.id ?? null;
}
/** An enquiry by its title (and company, when given); the newest when the title is used twice. */
async function leadByTitle(db: DB, title: string, company: string | null = null) {
  const rows = await db
    .select({ id: s.leads.id, companyId: s.leads.companyId })
    .from(s.leads)
    .where(and(eq(s.leads.title, title), isNull(s.leads.deletedAt), company ? eq(s.leads.companyId, company) : undefined))
    .orderBy(sql`${s.leads.createdAt} desc`)
    .limit(1);
  return rows[0] ?? null;
}

/** The wording of the sheet's header and footer (made-up text): a setting is filled with it only while it is empty. */
const QUOTE_SETTINGS = {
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
} as const;

export async function loadQuotesDemo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  // The module's own starting rows (discount kinds, sign-offs): added the way the module adds them at first use. A dry run only looks.
  if (!kit.dryRun) await ensureQuoteDefaults(db);

  const neha = await userId(db, "Neha Kulkarni");
  if (!neha) return void kit.skip("quotes:all", "Quotations demo", "the demo users are missing");
  const today = todayInIndia();

  // The sheet's header and footer are made-up text; the SAC code, tax rate, lead time, discount values and facility rates stay empty
  // until ACDRI gives them (Settings > Quotations). Each is filled ONLY while it is empty: a value that is there is never replaced.
  const [cur] = await db.select().from(s.settings).where(eq(s.settings.id, 1));
  const emptyOnes = (Object.keys(QUOTE_SETTINGS) as (keyof typeof QUOTE_SETTINGS)[]).filter((k) => !String((cur as Record<string, unknown> | undefined)?.[k] ?? "").trim());
  await kit.piece("quotes:settings", `the sheet's header and footer text (${emptyOnes.length ? `${emptyOnes.length} empty settings to fill` : "all filled already"})`, async () => emptyOnes.length === 0, async () => {
    const set: Record<string, unknown> = {};
    for (const k of emptyOnes) set[k] = sql`coalesce(nullif(${s.settings[k]}, ''), ${QUOTE_SETTINGS[k]})`;
    await db.update(s.settings).set(set).where(eq(s.settings.id, 1));
  });

  const haveFacility = new Set((await db.select({ d: s.quoteFacilities.deptCode, n: s.quoteFacilities.name }).from(s.quoteFacilities)).map((x) => `${x.d}|${x.n}`));
  const wantFacility = Object.entries(FACILITIES).flatMap(([dept, names]) => names.map((name, i) => ({ dept, name, i })));
  await kit.piece("quotes:facilities", `facility lists (${wantFacility.filter((f) => !haveFacility.has(`${f.dept}|${f.name}`)).length} of ${wantFacility.length} missing, no rates)`, async () => wantFacility.every((f) => haveFacility.has(`${f.dept}|${f.name}`)), async () => {
    for (const f of wantFacility) if (!haveFacility.has(`${f.dept}|${f.name}`)) await db.insert(s.quoteFacilities).values({ deptCode: f.dept, name: f.name, ratePerHour: null, sortOrder: f.i }).onConflictDoNothing();
  });
  const haveDept = new Set((await db.select({ d: s.quoteDeptSettings.deptCode }).from(s.quoteDeptSettings)).map((x) => x.d));
  await kit.piece("quotes:dept-settings", "terms and Test Request Form wording for ENV and RPL", async () => haveDept.has("ENV") && haveDept.has("RPL"), async () => {
  await db.insert(s.quoteDeptSettings).values({ deptCode: "ENV", terms: ENV_TERMS, trfIntro: "Environmental tests: please send the samples with their fixtures.", trfExtraQuestions: "Test standard and class, if any\nDuration of the test in hours" }).onConflictDoNothing();
  await db.insert(s.quoteDeptSettings).values({ deptCode: "RPL", terms: null, trfIntro: "Rubber and polymer tests: please state the compound and the batch.", trfExtraQuestions: "Conditioning needed before testing" }).onConflictDoNothing();
  });

  // The two enquiries are found by title. The lights enquiry is made by the CRM demo in this same run (or is there already).
  const lights = await companyId(db, "Demo Auto Lights Pvt Ltd");
  const lightsLeadRow = await leadByTitle(db, DEMO_LEAD_LIGHTS, lights);
  const westernLeadRow = await leadByTitle(db, DEMO_LEAD_WESTERN);
  const lightsLead = lightsLeadRow?.id ?? null;
  const westernLead = westernLeadRow?.id ?? null;
  const westernCompany = westernLeadRow?.companyId ?? null;
  const pune = await companyId(db, "Demo Precision Moulds Pvt Ltd");
  const [terms] = await db.select({ id: s.crmPaymentTerms.id }).from(s.crmPaymentTerms).orderBy(s.crmPaymentTerms.sortOrder).limit(1);
  // What the earlier loaders of this same run would add counts as there, so a dry run reads the same as a real one.
  const lightsReady = !!(lights && lightsLead) || (kit.willHave("crm:company:Demo Auto Lights Pvt Ltd") && kit.willHave(`crm:lead:${DEMO_LEAD_LIGHTS}`));
  if (!lightsReady) return void kit.skip("quotes:lights", "quotations for Demo Auto Lights", "the demo company or its enquiry is missing; run the CRM demo first");
  const lightsPending = !(lights && lightsLead);

  const haveRates = await db.select().from(s.quoteRates);
  const haveContracts = await db.select({ t: s.quoteRateContracts.title, c: s.quoteRateContracts.companyId }).from(s.quoteRateContracts);

  // A customer rate card (valid for a year) and a special rate and a contract waiting for approval.
  await kit.piece("quotes:rate-card:lights", "rate card of Demo Auto Lights (salt spray chamber)", async () => haveRates.some((r) => r.companyId === lights && r.kind === "CARD" && r.facility === "Salt spray chamber"), async () => {
  await db.insert(s.quoteRates).values({ companyId: lights!, kind: "CARD", deptCode: "ENV", facility: "Salt spray chamber", ratePerHour: "450.00", validFrom: addDays(today, -30), validTo: addDays(today, 335), note: "Agreed at the yearly review (demo)", status: "ACTIVE", createdBy: neha });
  });
  // The second facility of their quotation: a listed facility with no list rate and no card rate would send it to approval (Issue #113).
  await kit.piece("quotes:rate-card:lights-thermal", "rate card of Demo Auto Lights (thermal shock chamber)", async () => haveRates.some((r) => r.companyId === lights && r.kind === "CARD" && r.facility === "Thermal shock chamber"), async () => {
  await db.insert(s.quoteRates).values({ companyId: lights!, kind: "CARD", deptCode: "ENV", facility: "Thermal shock chamber", ratePerHour: "900.00", validFrom: addDays(today, -30), validTo: addDays(today, 335), note: "Agreed at the yearly review (demo)", status: "ACTIVE", createdBy: neha });
  });
  if (westernCompany || (westernLead === null && kit.willHave("crm:lead:" + DEMO_LEAD_WESTERN))) {
    await kit.piece("quotes:rate-card:western", "rate card of Western Drive (thermal shock chamber)", async () => haveRates.some((r) => r.companyId === westernCompany && r.kind === "CARD" && r.facility === "Thermal shock chamber"), async () => {
  await db.insert(s.quoteRates).values({ companyId: westernCompany!, kind: "CARD", deptCode: "ENV", facility: "Thermal shock chamber", ratePerHour: "900.00", validFrom: addDays(today, -60), validTo: null, note: "Rate card (demo)", status: "ACTIVE", createdBy: neha });
    });
  }
  // A special rate (row 1) and a rate contract (row 17) are asked for by the people the approval table lists (Level 4, a head of department);
  // if the demo has none, the quotation person asks (the table check is skipped for the demo only).
  const dir = await loadDirectory(db);
  const level4 = dir.levelHolders.get(4) ?? []; // row 1 is asked by Level 4 (HOD)
  const hod = level4.find((id) => dir.heads.get("RPL")?.includes(id)) ?? level4[0] ?? null;
  if (pune) {
    await kit.piece("quotes:special-rate:moulds", "special rate for Demo Precision Moulds (waiting for approval)", async () => haveRates.some((r) => r.companyId === pune && r.kind === "SPECIAL" && r.facility === "Universal testing machine"), async () => {
  const [r] = await db.insert(s.quoteRates).values({ companyId: pune, kind: "SPECIAL", deptCode: "RPL", facility: "Universal testing machine", ratePerHour: "380.00", validFrom: today, validTo: addDays(today, 180), note: "For the new moulds programme (demo)", status: "WAITING", createdBy: neha }).returning({ id: s.quoteRates.id });
  const req = await raiseFlow(db, { ruleKey: "quote_special_rate", subjectKind: "quote_special", subjectId: r.id, subjectLabel: "Special rate for Demo Precision Moulds Pvt Ltd", link: "/quotations/rates", deptCode: "RPL", summary: "Special rate for Demo Precision Moulds Pvt Ltd: Universal testing machine at Rs 380.00 per hour", reason: "A large order of tests is expected over the next six months.", requestedBy: hod ?? neha, checkRequester: hod ? undefined : false });
  await db.update(s.quoteRates).set({ requestId: req.id }).where(eq(s.quoteRates.id, r.id));
    });
    await kit.piece("quotes:rate-contract:moulds", "rate contract for Demo Precision Moulds (waiting for approval)", async () => haveContracts.some((c) => c.c === pune && c.t === "Annual testing contract (demo)"), async () => {
  const [c] = await db.insert(s.quoteRateContracts).values({ companyId: pune, title: "Annual testing contract (demo)", validFrom: today, validTo: addDays(today, 365), note: "Rates as in the attached sheet (demo)", status: "WAITING", createdBy: hod ?? neha }).returning({ id: s.quoteRateContracts.id });
  const creq = await raiseFlow(db, { ruleKey: "rate_contract", subjectKind: "rate_contract", subjectId: c.id, subjectLabel: "Rate contract: Annual testing contract (demo)", link: "/quotations/rates", summary: 'Rate contract "Annual testing contract (demo)" with Demo Precision Moulds Pvt Ltd', reason: "The customer asked for fixed rates for a year.", requestedBy: hod ?? neha, checkRequester: hod ? undefined : false });
  await db.update(s.quoteRateContracts).set({ requestId: creq.id }).where(eq(s.quoteRateContracts.id, c.id));
    });
  }

  // A quotation splits its GST by the customer's state (Issue #100) and is not saved without one, so a demo customer made without a state gets one here.
  const giveState = (company: string) => db.update(s.crmCompanies).set({ stateCode: "27" }).where(and(eq(s.crmCompanies.id, company), isNull(s.crmCompanies.stateCode), isNull(s.crmCompanies.gstin)));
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


  // An enquiry is quoted once its feasibility form is approved as Feasible (Issue #131); one that has a form already keeps it.
  const giveFeasible = (leadId: string, dept: string) => db.insert(s.labFeasibility).values({ leadId, formDate: today, deptCode: dept, decision: "Feasible", status: "APPROVED", preparedBy: neha }).onConflictDoNothing();

  // A quotation on ACDRI's sheet is the one with a revision history (an older-style quotation on the same enquiry does not count).
  const haveQuotes = new Set((await db.select({ l: s.quotations.leadId }).from(s.quotations).innerJoin(s.quoteRevisions, eq(s.quoteRevisions.quotationId, s.quotations.id))).map((x) => x.l));
  const haveTrf = new Set((await db.select({ l: s.trfForms.leadId }).from(s.trfForms)).map((x) => x.l));

  // 1) Demo Auto Lights: a quotation at the rate card, sent, then revised, with a negotiation round and a Test Request Form.
  await kit.piece("quotes:quotation:lights", "quotation for Demo Auto Lights (sent, revised, negotiation round, Test Request Form)", async () => !!lightsLead && haveQuotes.has(lightsLead), async () => {
      const lightsInput = await sheet(lightsLead!, lights!, "ENV", "Environmental and tensile tests for a new tail-lamp housing", [
      { testDetails: "Salt spray test, 96 hours, 12 housings", facility: "Salt spray chamber", ratePaise: 45000, hours: 96 },
      { testDetails: "Thermal shock, 50 cycles", facility: "Thermal shock chamber", ratePaise: 90000, hours: 20 },
    ], { discountKinds: ["MCCIA"] });
  await giveState(lights!);
  await giveFeasible(lightsLead!, "ENV");
  const q1 = await createAcdriQuotation(db, lightsInput, neha);
    await setAcdriStatus(db, q1.id, "SENT", neha);
    await reviseAcdriQuotation(db, q1.id, { ...lightsInput, lines: [{ ...lightsInput.lines[0], hours: 72 }, lightsInput.lines[1]] }, neha, { kind: "REVISION", reason: "The customer asked for 72 hours of salt spray instead of 96." });
    await addNegotiation(db, q1.id, { heldOn: addDays(today, -1), note: "The customer asked for a lower rate on the thermal shock test; we held the rate card rate." }, neha);
    if (!haveTrf.has(lightsLead!)) {
      await buildTrf(db, lightsLead!, neha).catch((e) => log(`TRF demo: ${e instanceof Error ? e.message : e}`));
      await markTrf(db, lightsLead!, "SENT", addDays(today, -3), neha).catch(() => undefined);
    }
  }, lightsPending ? ["crm:company:Demo Auto Lights Pvt Ltd", `crm:lead:${DEMO_LEAD_LIGHTS}`] : []);

  // 2) Western Drive: a rate that differs from the rate card. The quotation person cannot ask for approval (row 1 is asked by the head of
  // the department), so it shows "Approval not asked yet" and the head of the department asks for it on the quotation page.
  if (westernLead && westernCompany) {
    await kit.piece("quotes:quotation:western", "quotation for Western Drive (a rate that differs from the rate card)", async () => haveQuotes.has(westernLead), async () => {
  const wInput = await sheet(westernLead, westernCompany, "ENV", "Thermal shock and UTM tests for mounts", [{ testDetails: "Thermal shock, 100 cycles, 6 mounts", facility: "Thermal shock chamber", ratePaise: 80000, hours: 40 }]);
  await giveState(westernCompany);
  await giveFeasible(westernLead, "ENV");
  await createAcdriQuotation(db, wInput, neha);
    });
  }

  // A past issue on Demo Auto Lights, and one on a customer with a red flag (made up). Each note is added only when no note with that text is there.
  const haveIssues = new Set((await db.select({ c: s.companyIssues.companyId, n: s.companyIssues.note }).from(s.companyIssues)).map((x) => `${x.c}|${x.n}`));
  const LIGHTS_ISSUE = "A cheque for an earlier job came back once and was paid again the next week (demo note).";
  if (lights) await kit.piece("quotes:issue:lights", "past issue note on Demo Auto Lights", async () => haveIssues.has(`${lights}|${LIGHTS_ISSUE}`), async () => {
    await addCompanyIssue(db, lights, LIGHTS_ISSUE, neha).catch(() => undefined);
  });
  const sunrise = await companyId(db, "Sunrise Plastics");
  const SUNRISE_ISSUE = "Two cheques for earlier jobs bounced (demo note).";
  if (sunrise) {
    await kit.piece("quotes:issue:sunrise", "past issue note on Sunrise Plastics", async () => haveIssues.has(`${sunrise}|${SUNRISE_ISSUE}`), async () => {
      await addCompanyIssue(db, sunrise, SUNRISE_ISSUE, neha).catch(() => undefined);
    });
    // The red flag is a change to a company this loader did not make, so only on a database just emptied.
    if (kit.fresh && !kit.dryRun) await db.update(s.crmCompanies).set({ redFlag: true, redFlagReason: "Two cheques bounced on earlier jobs (demo).", redFlagAt: new Date() }).where(eq(s.crmCompanies.id, sunrise));
  }
  log(kit.summary("Quotations", from));
}
