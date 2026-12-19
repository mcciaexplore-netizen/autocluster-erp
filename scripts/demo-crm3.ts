/**
 * Demo data for the CRM module (Module 3): companies with contact people, customer types and tags, MSME and MCCIA certificates
 * (one about to expire, one expired), NDAs, and enquiries with several items and a recorded confirmation.
 * ACDRI's stages are added and the demo enquiries move onto them.
 * Every company and person here is made up. Run from loadModuleDemos (scripts/demo-modules.ts), after the demo enquiries exist.
 * Safe to run again: it finds what is there and adds only what is missing.
 */
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { createCompany, recordNda, saveCertificate, saveContact } from "../db/crm-company-writer";
import { ensureCrmModule3Defaults } from "../db/crm-m3-defaults";
import { applyAcdriStages, mapStages, type StageMove } from "../db/crm-stage-setup";
import { GENERIC_STAGE_MAPPING } from "../lib/crm/acdri-stages";
import { createLead } from "../db/lead-writer";
import * as s from "../db/schema";
import { addDays, todayInIndia } from "../lib/tickets";

interface DemoCompany {
  name: string;
  city: string;
  stateCode: string;
  pincode: string;
  address: string;
  gstin?: string;
  types: string[];
  tags: string[];
  contacts: { name: string; designation: string; accounts?: boolean; senior?: boolean; mobile: string; email: string; office?: string }[];
  /** Days from today: negative = already expired. */
  cert?: { kind: "MSME" | "MCCIA"; number: string; expiresIn: number };
  nda?: "shared";
}

const COMPANIES: DemoCompany[] = [
  {
    name: "Lumen Auto Lights Pvt Ltd", city: "Bhosari", stateCode: "27", pincode: "411026", address: "Plot 41, MIDC Bhosari", gstin: "27AABCL4471R1ZP",
    types: ["MCCIA member"], tags: ["Tier 1", "MNC"],
    contacts: [
      { name: "Sunil Rao", designation: "QA Manager", mobile: "9000100007", email: "sunil.rao@lumenauto.example" },
      { name: "Geeta Phadke", designation: "Accounts Officer", accounts: true, mobile: "9000100015", email: "accounts@lumenauto.example", office: "02000010001" },
      { name: "Ravindra Kane", designation: "Plant Head", senior: true, mobile: "9000100016", email: "ravindra.kane@lumenauto.example" },
    ],
    cert: { kind: "MCCIA", number: "MCCIA/M/04417", expiresIn: 12 },
    nda: "shared",
  },
  {
    name: "Pune Precision Moulds Pvt Ltd", city: "Pune", stateCode: "27", pincode: "411019", address: "Gat 214, Moshi Road", gstin: "27AAECP3380K1ZB",
    types: ["MSME", "MCCIA member"], tags: ["Tier 2"],
    contacts: [
      { name: "Farhan Shaikh", designation: "Director", senior: true, mobile: "9000100013", email: "farhan@punemoulds.example" },
      { name: "Anita Kolte", designation: "Accountant", accounts: true, mobile: "9000100017", email: "accounts@punemoulds.example" },
    ],
    cert: { kind: "MSME", number: "UDYAM-MH-26-0044172", expiresIn: -20 },
  },
  {
    name: "Sahyadri Auto Components Pvt Ltd", city: "Pune", stateCode: "27", pincode: "411057", address: "B-12, Hinjewadi Phase 2", gstin: "27AAJCS8841M1ZC",
    types: ["MSME", "OEM"], tags: ["OEM", "Tier 1"],
    contacts: [
      { name: "Rohan Kulkarni", designation: "Purchase Head", mobile: "9000100012", email: "rohan@sahyadriauto.example" },
      { name: "Pallavi Sathe", designation: "Finance Executive", accounts: true, mobile: "9000100011", email: "finance@sahyadriauto.example" },
    ],
    cert: { kind: "MSME", number: "UDYAM-MH-26-0031209", expiresIn: 300 },
  },
  {
    name: "Demo Tooling Works Pvt Ltd", city: "Pune", stateCode: "27", pincode: "411013", address: "Survey 77, Hadapsar Industrial Estate",
    types: ["MCCIA member"], tags: ["Tier 2"],
    contacts: [{ name: "Neha Patil", designation: "Purchase Manager", mobile: "9000100011", email: "neha@demotooling.example" }],
    cert: { kind: "MCCIA", number: "MCCIA/M/03120", expiresIn: 190 },
    nda: "shared",
  },
  {
    name: "Mulashi Biotech Instruments LLP", city: "Pune", stateCode: "27", pincode: "411033", address: "Incubation Centre, Pimpri",
    types: [], tags: ["New Customer"],
    contacts: [{ name: "Tanvi Gokhale", designation: "Founder", mobile: "9000100018", email: "tanvi@mulashibio.example", senior: true }],
  },
];

export async function loadCrm3Demo(db: DB, log: (m: string) => void) {
  await ensureCrmModule3Defaults(db);
  const types = new Map((await db.select().from(s.crmCustomerTypes)).map((t) => [t.name, t.id]));
  const tags = new Map((await db.select().from(s.crmCustomerTags)).map((t) => [t.name, t.id]));
  const today = todayInIndia();
  const byKey = new Map((await db.select().from(s.crmCompanies).where(isNull(s.crmCompanies.deletedAt))).map((c) => [c.name.trim().toLowerCase(), c]));

  let made = 0;
  const idOf: Record<string, string> = {};
  for (const d of COMPANIES) {
    let company = byKey.get(d.name.toLowerCase());
    if (!company) {
      company = await createCompany(db, { name: d.name, city: d.city, stateCode: d.stateCode, pincode: d.pincode, addressLine1: d.address, gstRegistered: d.gstin ? true : null, gstin: d.gstin ?? null });
      made++;
    } else {
      await db.update(s.crmCompanies).set({ addressLine1: d.address, stateCode: d.stateCode, pincode: d.pincode, ...(d.gstin ? { gstRegistered: true, gstin: d.gstin } : {}) }).where(eq(s.crmCompanies.id, company.id));
    }
    idOf[d.name] = company.id;
    const typeIds = d.types.map((n) => types.get(n)).filter((x): x is string => !!x);
    const tagIds = d.tags.map((n) => tags.get(n)).filter((x): x is string => !!x);
    if (typeIds.length) await db.insert(s.crmCompanyTypes).values(typeIds.map((typeId) => ({ companyId: company!.id, typeId }))).onConflictDoNothing();
    if (tagIds.length) await db.insert(s.crmCompanyTags).values(tagIds.map((tagId) => ({ companyId: company!.id, tagId }))).onConflictDoNothing();

    const have = await db.select({ name: s.crmContacts.name }).from(s.crmContacts).where(and(eq(s.crmContacts.companyId, company.id), isNull(s.crmContacts.deletedAt)));
    const names = new Set(have.map((h) => h.name.trim().toLowerCase()));
    for (const c of d.contacts) {
      if (names.has(c.name.toLowerCase())) continue;
      await saveContact(db, company.id, null, {
        name: c.name,
        designation: c.designation,
        kind: c.accounts ? "ACCOUNTS" : "GENERAL",
        isSenior: !!c.senior,
        isPrimary: !have.length && c === d.contacts[0],
        phones: [{ number: c.mobile, kind: "MOBILE" }, ...(c.office ? [{ number: c.office, kind: "OFFICE" as const }] : [])],
        emails: [{ email: c.email, label: c.accounts ? "accounts" : null }],
      });
    }
    const certs = await db.select({ id: s.crmCertificates.id }).from(s.crmCertificates).where(eq(s.crmCertificates.companyId, company.id)).limit(1);
    if (d.cert && !certs.length) await saveCertificate(db, company.id, null, { kind: d.cert.kind, number: d.cert.number, issuedOn: addDays(today, d.cert.expiresIn - 365), expiresOn: addDays(today, d.cert.expiresIn) });
    const ndas = await db.select({ id: s.crmNdas.id }).from(s.crmNdas).where(eq(s.crmNdas.companyId, company.id)).limit(1);
    if (d.nda && !ndas.length) await recordNda(db, { companyId: company.id, kind: "ACDRI", status: "SHARED", sharedOn: addDays(today, -4), note: "Shared by email" });
  }

  // ACDRI's 27 steps; the demo enquiries in New and Contacted move onto them.
  const applied = await applyAcdriStages(db);
  // The old starter stages are replaced the way the mapping screen suggests (the same call the screen makes).
  const starters = await db.select().from(s.crmStages).where(and(eq(s.crmStages.type, "OPEN"), isNull(s.crmStages.key)));
  const acdriStages = await db.select().from(s.crmStages).where(isNotNull(s.crmStages.key));
  const moves: StageMove[] = [];
  for (const st of starters) {
    const to = acdriStages.find((a) => a.key === GENERIC_STAGE_MAPPING[st.name]);
    if (!to) continue;
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(s.leads).where(and(eq(s.leads.stageId, st.id), isNull(s.leads.deletedAt)));
    moves.push({ fromId: st.id, toId: to.id, expected: n });
  }
  const mapped = moves.length ? await mapStages(db, moves) : { moved: 0, removed: [] as string[] };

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
  const lumen = idOf["Lumen Auto Lights Pvt Ltd"];
  const [lumenContact] = await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, lumen), eq(s.crmContacts.name, "Sunil Rao")));
  const [lumenSenior] = await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, lumen), eq(s.crmContacts.name, "Ravindra Kane")));
  const TITLE_A = "Environmental and tensile tests for a new tail-lamp housing";
  if (!existing.has(TITLE_A) && source && lumenContact) {
    const quotation = await stage("quotation");
    await createLead(db, {
      title: TITLE_A,
      sourceId: source.id,
      stageId: quotation?.id ?? null,
      companyId: lumen,
      contactId: lumenContact.id,
      seniorContactId: lumenSenior?.id ?? null,
      companyName: "Lumen Auto Lights Pvt Ltd",
      contactName: "Sunil Rao",
      phone: "9000100007",
      email: "sunil.rao@lumenauto.example",
      city: "Bhosari",
      enquiryDate: addDays(today, -6),
      items: [
        { deptCode: "ENV", serviceId: await dept("ENV"), description: "Thermal shock, 200 cycles", quantity: "6" },
        { deptCode: "RPL", serviceId: await dept("RPL"), description: "Tensile test on the housing material", quantity: "10" },
      ],
      customerTypeIds: [types.get("MCCIA member")].filter((x): x is string => !!x),
      strict: true,
    });
  }

  // An enquiry from a start-up, at the first stage, with a "Why Other?" style source.
  const TITLE_B = "Prototype housing for a portable diagnostic device";
  const mulashi = idOf["Mulashi Biotech Instruments LLP"];
  const [tanvi] = await db.select().from(s.crmContacts).where(and(eq(s.crmContacts.companyId, mulashi), eq(s.crmContacts.name, "Tanvi Gokhale")));
  if (!existing.has(TITLE_B) && (startup ?? source) && tanvi) {
    await createLead(db, {
      title: TITLE_B,
      sourceId: (startup ?? source).id,
      companyId: mulashi,
      contactId: tanvi.id,
      companyName: "Mulashi Biotech Instruments LLP",
      contactName: "Tanvi Gokhale",
      phone: "9000100018",
      email: "tanvi@mulashibio.example",
      city: "Pune",
      enquiryDate: addDays(today, -1),
      items: [{ deptCode: "RPT", serviceId: await dept("RPT"), description: "Three SLA housings, two iterations", quantity: "6" }],
      strict: true,
    });
  }

  // A confirmation on a won enquiry that has none yet (as the Won stage asks).
  const wonStages = (await db.select({ id: s.crmStages.id }).from(s.crmStages).where(eq(s.crmStages.type, "WON"))).map((x) => x.id);
  if (wonStages.length) await db.update(s.leads).set({ confirmationKind: "PO", confirmationNote: "PO 4500123 received by email", confirmedAt: new Date() }).where(and(isNull(s.leads.confirmedAt), inArray(s.leads.stageId, wonStages)));

  log(`CRM: ${made} demo companies added, ${COMPANIES.length} with contacts, types and tags; ACDRI's stages added (${applied.crmAdded} enquiry stages, ${applied.projectAdded} project steps, ${mapped.moved} enquiries moved).`);
}
