/**
 * Demo data for the CRM module (Module 3): companies with contact people, customer types and tags, MSME and MCCIA certificates
 * (one about to expire, one expired), NDAs, and enquiries with several items and a recorded confirmation.
 * ACDRI's stages are added and the demo enquiries move onto them.
 * Every company and person here is made up. Run from loadModuleDemos (scripts/demo-modules.ts), after the demo enquiries exist.
 * Safe to run again (see scripts/demo-kit.ts): it finds each company, contact and enquiry by NAME and adds only what is missing. It never
 * changes a company it did not make (no address, GST or red-flag edits), and the step that moves enquiries off the old starter stages onto
 * ACDRI's runs only on a database just emptied (`fresh`).
 */
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { DemoRun, runFor } from "./demo-kit";
import { createCompany, recordNda, saveCertificate, saveContact } from "../db/crm-company-writer";
import { ensureCrmModule3Defaults } from "../db/crm-m3-defaults";
import { applyAcdriStages, mapStages, type StageMove } from "../db/crm-stage-setup";
import { ACDRI_CRM_STAGES, ACDRI_PROJECT_STAGES, GENERIC_STAGE_MAPPING } from "../lib/crm/acdri-stages";
import { createLead } from "../db/lead-writer";
import * as s from "../db/schema";
import { DEMO_ENQUIRY_RATE_TYPES } from "./demo-crm";
import { DEMO_WEBSITE_RATE_TYPES } from "./demo-website-enquiries";
import { ensureDemoRateType, hasDemoRateType, type DemoRateType } from "./demo-customer-types";
import { addDays, todayInIndia } from "../lib/tickets";

interface DemoCompany {
  name: string;
  city: string;
  stateCode: string;
  pincode: string;
  address: string;
  gstin?: string;
  types: string[];
  /** The one price type of the customer (Issue #113): MSME or OEM (a Tier 1 or Tier 2 customer is OEM). */
  rateType: DemoRateType;
  tags: string[];
  contacts: { name: string; designation: string; accounts?: boolean; senior?: boolean; mobile: string; email: string; office?: string }[];
  /** Days from today: negative = already expired. */
  cert?: { kind: "MSME" | "MCCIA"; number: string; expiresIn: number };
  nda?: "shared";
}

const COMPANIES: DemoCompany[] = [
  {
    name: "Demo Auto Lights Pvt Ltd", city: "Bhosari", stateCode: "27", pincode: "411026", address: "Plot 41, MIDC Bhosari", gstin: "27AABCL4471R1ZP",
    types: ["OEM", "MCCIA member"], rateType: "OEM", tags: ["Tier 1", "MNC"],
    contacts: [
      { name: "Sunil Rao", designation: "QA Manager", mobile: "9000100007", email: "sunil.rao@demolights.example" },
      { name: "Geeta Phadke", designation: "Accounts Officer", accounts: true, mobile: "9000100015", email: "accounts@demolights.example", office: "02000010001" },
      { name: "Ravindra Kane", designation: "Plant Head", senior: true, mobile: "9000100016", email: "ravindra.kane@demolights.example" },
    ],
    cert: { kind: "MCCIA", number: "MCCIA/M/04417", expiresIn: 12 },
    nda: "shared",
  },
  {
    name: "Demo Precision Moulds Pvt Ltd", city: "Pune", stateCode: "27", pincode: "411019", address: "Gat 214, Moshi Road", gstin: "27AAECP3380K1ZB",
    types: ["MSME", "MCCIA member"], rateType: "MSME", tags: ["Tier 2"],
    contacts: [
      { name: "Farhan Shaikh", designation: "Director", senior: true, mobile: "9000100013", email: "farhan@punemoulds.example" },
      { name: "Anita Kolte", designation: "Accountant", accounts: true, mobile: "9000100017", email: "accounts@punemoulds.example" },
    ],
    cert: { kind: "MSME", number: "UDYAM-MH-26-0044172", expiresIn: -20 },
  },
  {
    name: "Demo Auto Components Pvt Ltd", city: "Pune", stateCode: "27", pincode: "411057", address: "B-12, Hinjewadi Phase 2", gstin: "27AAJCS8841M1ZC",
    types: ["OEM"], rateType: "OEM", tags: ["OEM", "Tier 1"],
    contacts: [
      { name: "Rohan Kulkarni", designation: "Purchase Head", mobile: "9000100012", email: "rohan@demoauto.example" },
      { name: "Pallavi Sathe", designation: "Finance Executive", accounts: true, mobile: "9000100011", email: "finance@demoauto.example" },
    ],
    cert: { kind: "MSME", number: "UDYAM-MH-26-0031209", expiresIn: 300 },
  },
  {
    name: "Demo Tooling Works Pvt Ltd", city: "Pune", stateCode: "27", pincode: "411013", address: "Survey 77, Hadapsar Industrial Estate",
    types: ["OEM", "MCCIA member"], rateType: "OEM", tags: ["Tier 2"],
    contacts: [{ name: "Neha Patil", designation: "Purchase Manager", mobile: "9000100011", email: "neha@demotooling.example" }],
    cert: { kind: "MCCIA", number: "MCCIA/M/03120", expiresIn: 190 },
    nda: "shared",
  },
  {
    name: "Mulashi Biotech Instruments LLP", city: "Pune", stateCode: "27", pincode: "411033", address: "Incubation Centre, Pimpri",
    types: ["MSME"], rateType: "MSME", tags: ["New Customer"],
    contacts: [{ name: "Tanvi Gokhale", designation: "Founder", mobile: "9000100018", email: "tanvi@mulashibio.example", senior: true }],
  },
];

/** The two enquiries this loader makes; the Quotations demo finds the first one by this title (not by its number). */
export const DEMO_LEAD_LIGHTS = "Environmental and tensile tests for a new tail-lamp housing";
export const DEMO_LEAD_STARTUP = "Prototype housing for a portable diagnostic device";

export async function loadCrm3Demo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  const [defaults] = await db.select({ at: s.settings.crmM3DefaultsAt }).from(s.settings).where(eq(s.settings.id, 1));
  await kit.piece("crm:defaults", "CRM starting lists (customer types, tags, sources)", async () => !!defaults?.at, async () => {
    await ensureCrmModule3Defaults(db);
  });
  const types = new Map((await db.select().from(s.crmCustomerTypes)).map((t) => [t.name, t.id]));
  const tags = new Map((await db.select().from(s.crmCustomerTags)).map((t) => [t.name, t.id]));
  const today = todayInIndia();
  const byKey = new Map((await db.select().from(s.crmCompanies).where(isNull(s.crmCompanies.deletedAt))).map((c) => [c.name.trim().toLowerCase(), c]));

  const idOf: Record<string, string> = {};
  const nameOf: Record<string, string> = {};
  for (const d of COMPANIES) {
    const key = `crm:company:${d.name}`;
    let company = byKey.get(d.name.toLowerCase());
    await kit.piece(key, `company ${d.name}`, async () => !!company, async () => {
      company = await createCompany(db, { name: d.name, city: d.city, stateCode: d.stateCode, pincode: d.pincode, addressLine1: d.address, gstRegistered: d.gstin ? true : null, gstin: d.gstin ?? null });
      const typeIds = d.types.map((n) => types.get(n)).filter((x): x is string => !!x);
      const tagIds = d.tags.map((n) => tags.get(n)).filter((x): x is string => !!x);
      if (typeIds.length) await db.insert(s.crmCompanyTypes).values(typeIds.map((typeId) => ({ companyId: company!.id, typeId }))).onConflictDoNothing();
      if (tagIds.length) await db.insert(s.crmCompanyTags).values(tagIds.map((tagId) => ({ companyId: company!.id, tagId }))).onConflictDoNothing();
    });
    // A demo company made before the price type was added gets it here (the one price type, nothing else changed).
    await kit.piece(`${key}:price-type`, `${d.rateType} price type of ${d.name}`, async () => !company || (await hasDemoRateType(db, company.id, d.rateType)), async () => {
      await ensureDemoRateType(db, company!.id, d.rateType);
    }, [key]);
    if (company) {
      idOf[d.name] = company.id;
      nameOf[d.name] = company.name;
    }

    const have = company ? await db.select({ name: s.crmContacts.name }).from(s.crmContacts).where(and(eq(s.crmContacts.companyId, company.id), isNull(s.crmContacts.deletedAt))) : [];
    const names = new Set(have.map((h) => h.name.trim().toLowerCase()));
    for (const c of d.contacts) {
      await kit.piece(`${key}:contact:${c.name}`, `contact ${c.name} of ${d.name}`, async () => names.has(c.name.toLowerCase()), async () => {
        await saveContact(db, company!.id, null, {
          name: c.name,
          designation: c.designation,
          kind: c.accounts ? "ACCOUNTS" : "GENERAL",
          isSenior: !!c.senior,
          isPrimary: !have.length && c === d.contacts[0],
          phones: [{ number: c.mobile, kind: "MOBILE" }, ...(c.office ? [{ number: c.office, kind: "OFFICE" as const }] : [])],
          emails: [{ email: c.email, label: c.accounts ? "accounts" : null }],
        });
      }, [key]);
    }
    if (d.cert) {
      const cert = d.cert;
      const certs = company ? await db.select({ id: s.crmCertificates.id }).from(s.crmCertificates).where(eq(s.crmCertificates.companyId, company.id)).limit(1) : [];
      await kit.piece(`${key}:certificate`, `${cert.kind} certificate of ${d.name}`, async () => certs.length > 0, async () => {
        await saveCertificate(db, company!.id, null, { kind: cert.kind, number: cert.number, issuedOn: addDays(today, cert.expiresIn - 365), expiresOn: addDays(today, cert.expiresIn) });
      }, [key]);
    }
    if (d.nda) {
      const ndas = company ? await db.select({ id: s.crmNdas.id }).from(s.crmNdas).where(eq(s.crmNdas.companyId, company.id)).limit(1) : [];
      await kit.piece(`${key}:nda`, `NDA of ${d.name}`, async () => ndas.length > 0, async () => {
        await recordNda(db, { companyId: company!.id, kind: "ACDRI", status: "SHARED", sharedOn: addDays(today, -4), note: "Shared by email" });
      }, [key]);
    }
  }

  // The companies of the CRM demo's and the website demo's enquiries (not made here) carry their one price type too, so a demo quotation can pick a list rate (Issue #113).
  const here = new Set(COMPANIES.map((c) => c.name.toLowerCase()));
  for (const [name, rateType] of Object.entries({ ...DEMO_WEBSITE_RATE_TYPES, ...DEMO_ENQUIRY_RATE_TYPES })) {
    if (here.has(name.toLowerCase())) continue;
    const [co] = await db.select({ id: s.crmCompanies.id }).from(s.crmCompanies).where(and(eq(s.crmCompanies.name, name), isNull(s.crmCompanies.deletedAt)));
    await kit.piece(`crm:company:${name}:price-type`, `${rateType} price type of ${name}`, async () => !co || (await hasDemoRateType(db, co.id, rateType)), async () => {
      await ensureDemoRateType(db, co!.id, rateType);
    });
  }

  // ACDRI's 27 steps are added when any is missing (adding them also records a change line, so a second run leaves it alone).
  const haveCrmKeys = new Set((await db.select({ k: s.crmStages.key }).from(s.crmStages)).map((x) => x.k));
  const haveProjectKeys = new Set((await db.select({ k: s.projectStages.key }).from(s.projectStages)).map((x) => x.k));
  await kit.piece("crm:acdri-stages", "ACDRI's enquiry stages and project steps", async () => ACDRI_CRM_STAGES.every((x) => haveCrmKeys.has(x.key)) && ACDRI_PROJECT_STAGES.every((x) => haveProjectKeys.has(x.key)), async () => {
    await applyAcdriStages(db);
  });
  // The old starter stages are replaced the way the mapping screen suggests: moves enquiries off them and removes them, so only on a database just emptied.
  let mapped = { moved: 0, removed: [] as string[] };
  if (kit.fresh && !kit.dryRun) {
    const starters = await db.select().from(s.crmStages).where(and(eq(s.crmStages.type, "OPEN"), isNull(s.crmStages.key)));
    const acdriStages = await db.select().from(s.crmStages).where(isNotNull(s.crmStages.key));
    const moves: StageMove[] = [];
    for (const st of starters) {
      const to = acdriStages.find((a) => a.key === GENERIC_STAGE_MAPPING[st.name]);
      if (!to) continue;
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.leads).where(and(eq(s.leads.stageId, st.id), isNull(s.leads.deletedAt)));
      moves.push({ fromId: st.id, toId: to.id, expected: n });
    }
    if (moves.length) mapped = await mapStages(db, moves);
  }

  const stage = async (key: string) => {
    const [st] = await db.select().from(s.crmStages).where(eq(s.crmStages.key, key));
    return st;
  };
  const dept = async (code: string) => {
    const [row] = await db.select({ id: s.services.id }).from(s.services).where(and(eq(s.services.deptCode, code), eq(s.services.isActive, true))).orderBy(asc(s.services.id)).limit(1);
    return row?.id ?? null;
  };
  const [source] = await db.select().from(s.crmSources).orderBy(asc(s.crmSources.sortOrder)).limit(1);
  const startup = (await db.select().from(s.crmSources).where(eq(s.crmSources.name, "Startup")))[0];
  const existing = new Set((await db.select({ t: s.leads.title }).from(s.leads).where(isNull(s.leads.deletedAt))).map((l) => l.t));

  // Enquiries made with the full form: several items, customer types, a company and contact picked from the list.
  const lightsKey = "crm:company:Demo Auto Lights Pvt Ltd";
  const lights = idOf["Demo Auto Lights Pvt Ltd"];
  const [lightsContact] = lights ? await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, lights), eq(s.crmContacts.name, "Sunil Rao"))) : [];
  const [lightsSenior] = lights ? await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, lights), eq(s.crmContacts.name, "Ravindra Kane"))) : [];
  await kit.piece(`crm:lead:${DEMO_LEAD_LIGHTS}`, `enquiry "${DEMO_LEAD_LIGHTS}"`, async () => existing.has(DEMO_LEAD_LIGHTS), async () => {
    if (!source || !lightsContact) return void log("CRM: the lights enquiry was not added (no source or contact yet).");
    const quotation = await stage("quotation");
    await createLead(db, {
      title: DEMO_LEAD_LIGHTS,
      sourceId: source.id,
      stageId: quotation?.id ?? null,
      companyId: lights,
      contactId: lightsContact.id,
      seniorContactId: lightsSenior?.id ?? null,
      companyName: nameOf["Demo Auto Lights Pvt Ltd"],
      contactName: "Sunil Rao",
      phone: "9000100007",
      email: "sunil.rao@demolights.example",
      city: "Bhosari",
      enquiryDate: addDays(today, -6),
      items: [
        { deptCode: "ENV", serviceId: await dept("ENV"), description: "Thermal shock, 200 cycles", quantity: "6" },
        { deptCode: "RPL", serviceId: await dept("RPL"), description: "Tensile test on the housing material", quantity: "10" },
      ],
      customerTypeIds: [types.get("MCCIA member")].filter((x): x is string => !!x),
      strict: true,
    });
  }, [lightsKey, `${lightsKey}:contact:Sunil Rao`]);

  // An enquiry from a start-up, at the first stage, with a "Why Other?" style source.
  const mulashiKey = "crm:company:Mulashi Biotech Instruments LLP";
  const mulashi = idOf["Mulashi Biotech Instruments LLP"];
  const [tanvi] = mulashi ? await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, mulashi), eq(s.crmContacts.name, "Tanvi Gokhale"))) : [];
  await kit.piece(`crm:lead:${DEMO_LEAD_STARTUP}`, `enquiry "${DEMO_LEAD_STARTUP}"`, async () => existing.has(DEMO_LEAD_STARTUP), async () => {
    if (!(startup ?? source) || !tanvi) return void log("CRM: the start-up enquiry was not added (no source or contact yet).");
    await createLead(db, {
      title: DEMO_LEAD_STARTUP,
      sourceId: (startup ?? source).id,
      companyId: mulashi,
      contactId: tanvi.id,
      companyName: nameOf["Mulashi Biotech Instruments LLP"],
      contactName: "Tanvi Gokhale",
      phone: "9000100018",
      email: "tanvi@mulashibio.example",
      city: "Pune",
      enquiryDate: addDays(today, -1),
      items: [{ deptCode: "RPT", serviceId: await dept("RPT"), description: "Three SLA housings, two iterations", quantity: "6" }],
      strict: true,
    });
  }, [mulashiKey, `${mulashiKey}:contact:Tanvi Gokhale`]);

  // A confirmation on a won enquiry that has none yet (as the Won stage asks): it updates enquiries this loader did not make, so only on a database just emptied.
  if (kit.fresh && !kit.dryRun) {
    const wonStages = (await db.select({ id: s.crmStages.id }).from(s.crmStages).where(eq(s.crmStages.type, "WON"))).map((x) => x.id);
    if (wonStages.length) await db.update(s.leads).set({ confirmationKind: "PO", confirmationNote: "PO 4500123 received by email", confirmedAt: new Date() }).where(and(isNull(s.leads.confirmedAt), inArray(s.leads.stageId, wonStages)));
  }

  log(`${kit.summary("CRM", from)}${mapped.moved ? ` ${mapped.moved} enquiries moved onto ACDRI's stages.` : ""}`);
}
