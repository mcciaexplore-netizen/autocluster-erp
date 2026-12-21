/**
 * Invoicing (Module 7), against a real database. Run it on its OWN test database, because database tests drop and rebuild the one they
 * use and other sessions share the default one:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_invoicing npx vitest run tests/invoicing-module7.db.test.ts
 *
 * Stage 1 (this part): what comes with the app and what stays empty until Accounts chooses; the document numbers (refused until set,
 * per department or for the institute, restarting each financial year or month, a starting number, never twice, skipping a number
 * already used); Settings > Invoicing (every field has a limit, the pictures must be PNG or JPG uploads and never a company's NDA or
 * certificate); the HSN / SAC list and its import (checking only, importing twice changes nothing, a typed rate survives); who may do
 * what; a switched-off module refuses its actions; every change is in History.
 */
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook, which History reads
import { createCompany } from "@/db/crm-company-writer";
import { ensureInvoicingDefaults, getInvoiceSettings } from "@/db/invoicing-common";
import { takeDocNumber } from "@/db/invoicing-numbers";
import { importTaxCodes, listTaxCodes, saveInvoiceSettings, saveNumberRule, saveTaxCode, setTaxCodeActive } from "@/db/invoicing-settings-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureCustomerForCompany } from "@/db/quote-acdri-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import { setActorResolver } from "@/lib/auth/actor";
import * as s from "@/db/schema";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { mayOpenFile } from "@/lib/file-access";
import { INVOICE_KINDS } from "@/lib/invoicing/number";
import { DEFAULT_COPIES, DEFAULT_GST_RATES, LIMIT, type InvoiceSettingsInput } from "@/lib/invoicing/settings";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } })); // read when used, not when the first file imports it
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const history = async (type: string, id: string) => db.select().from(s.activityLog).where(and(eq(s.activityLog.entityType, type), eq(s.activityLog.entityId, id))).orderBy(s.activityLog.id);
const take = (kind: (typeof INVOICE_KINDS)[number], dept: string, date: string) => db.transaction((tx) => takeDocNumber(tx, kind, dept, date));
const rule = (pattern: string, scope: string, reset: string, extra: { prefix?: string; startNo?: number } = {}) => ({ prefix: extra.prefix ?? "", pattern, scope, reset, startNo: extra.startNo ?? 1 });
const upload = async (name: string, kind: typeof s.files.$inferInsert["kind"] = "CRM", mime = "image/png") => (await db.insert(s.files).values({ kind, blobPath: `local/${name}`, fileName: name, size: 10, mime }).returning({ id: s.files.id }))[0].id;

const FULL: InvoiceSettingsInput = {
  pan: "ABCDE1234F",
  bankAccountName: "Demo Institute Account",
  bankName: "Demo Bank",
  bankBranch: "Demo Branch",
  bankAccountNo: "000011112222",
  bankIfsc: "ABCD0123456",
  logoFileId: null,
  sealFileId: null,
  signatureFileId: null,
  signatoryLabel: "Authorised Signatory",
  footerLine: "",
  rounding: "NONE",
  wordsOnly: true,
  showPlaceOfSupply: true,
  showEway: false,
  showTransport: false,
  paymentReceipts: true,
  showTaxSummary: false,
  gstRates: [0, 5, 12, 18, 28],
  copies: [...DEFAULT_COPIES],
  defaultPaymentTerms: "",
  defaultDeliveryTerms: "",
  defaultNotes: "",
  taxNote: "",
  declarationText: "",
  certificateText: "",
  computerGeneratedText: "",
  remindersOn: true,
  remindDaysBefore: 3,
  remindEveryDays: 7,
  fyStartMonth: 4,
  einvoiceMode: "manual",
};

describe.skipIf(skip)("Invoicing (Module 7, database)", () => {
  let company: { id: string; name: string };

  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true, crm: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    // Someone is signed in, so the Activity log (History) records what is done.
    const [m] = await db.insert(s.teamMembers).values({ name: "Fiona Finance" }).returning({ id: s.teamMembers.id });
    const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: "Fiona Finance", email: "fiona.finance@example.test", canSignIn: true }).returning({ id: s.appUsers.id });
    setActorResolver(async () => ({ userId: u.id, name: "Fiona Finance", teamMemberId: m.id }));
    company = await createCompany(db, { name: "Demo Invoicing Works Pvt Ltd", addressLine1: "Plot 1, Demo Estate", city: "Pune", pincode: "411019", gstRegistered: false });
  }, 240_000);
  afterAll(() => pool.end());

  describe("what comes with the app, and what stays empty until Accounts chooses", () => {
    it("one settings row and one numbering row for each kind of document, once, even if the set-up runs twice", async () => {
      await ensureInvoicingDefaults(db);
      await ensureInvoicingDefaults(db);
      expect(await db.select().from(s.invoiceSettings)).toHaveLength(1);
      expect((await db.select().from(s.invoiceNumberRules)).map((r) => r.kind).sort()).toEqual([...INVOICE_KINDS].sort());
    });

    it("every text, every number pattern, the bank details and the pictures are empty: nothing is filled in for ACDRI", async () => {
      const st = await getInvoiceSettings(db);
      for (const k of ["pan", "bankAccountName", "bankName", "bankBranch", "bankAccountNo", "bankIfsc", "footerLine", "defaultPaymentTerms", "defaultDeliveryTerms", "defaultNotes", "taxNote", "declarationText", "certificateText", "computerGeneratedText"] as const) {
        expect(st[k], k).toBe("");
      }
      expect(st.sealFileId).toBeNull();
      expect(st.signatureFileId).toBeNull();
      for (const r of await db.select().from(s.invoiceNumberRules)) {
        expect([r.prefix, r.pattern, r.scope, r.reset, r.startNo], r.kind).toEqual(["", "", null, null, 1]);
      }
      expect(await db.select().from(s.invoiceTaxCodes)).toHaveLength(0);
    });

    it("the starting choices: no rounding, three copies, the usual GST rates, e-way and transport lines off, reminders on", async () => {
      const st = await getInvoiceSettings(db);
      expect(st.rounding).toBe("NONE");
      expect(st.copies).toEqual(DEFAULT_COPIES);
      expect(st.gstRates).toEqual(DEFAULT_GST_RATES);
      expect([st.showPlaceOfSupply, st.showEway, st.showTransport, st.wordsOnly, st.remindersOn]).toEqual([true, false, false, true, true]);
      expect(st.signatoryLabel).toBe("Authorised Signatory");
    });

    it("the financial year starts in April and the e-invoice details are typed in by hand, until Accounts changes it", async () => {
      const st = await getInvoiceSettings(db);
      expect([st.fyStartMonth, st.einvoiceMode, st.logoFileId]).toEqual([4, "manual", null]);
    });
  });

  describe("document numbers", () => {
    it("nothing is numbered until the pattern and how it counts are chosen: every kind refuses, in plain words", async () => {
      for (const kind of INVOICE_KINDS) await expect(take(kind, "ENV", "2026-12-20"), kind).rejects.toThrow(/not set up yet.*Settings > Invoicing/);
      // a pattern alone is not enough
      await saveNumberRule(db, "TAX_INVOICE", rule("{dept}/{fy4}{seq5}", "", ""));
      await expect(take("TAX_INVOICE", "ENV", "2026-12-20")).rejects.toThrow(/whole institute or for each department/);
      await saveNumberRule(db, "TAX_INVOICE", rule("{dept}/{fy4}{seq5}", "DEPARTMENT", ""));
      await expect(take("TAX_INVOICE", "ENV", "2026-12-20")).rejects.toThrow(/every month or every year/);
    });

    it("a tax invoice number for each department that starts again every financial year (April): {dept}/{fy4}{seq5}", async () => {
      await saveNumberRule(db, "TAX_INVOICE", rule("{dept}/{fy4}{seq5}", "DEPARTMENT", "YEAR"));
      expect((await take("TAX_INVOICE", "ENV", "2026-12-20")).number).toBe("ENV/262700001");
      expect((await take("TAX_INVOICE", "ENV", "2026-12-21")).number).toBe("ENV/262700002");
      expect((await take("TAX_INVOICE", "PPF", "2026-12-21")).number).toBe("PPF/262700001"); // another department counts on its own
      expect((await take("TAX_INVOICE", "ENV", "2027-03-31")).number).toBe("ENV/262700003"); // the last day of the financial year
      expect((await take("TAX_INVOICE", "ENV", "2027-04-01")).number).toBe("ENV/272800001"); // April: starts again
      expect((await take("TAX_INVOICE", "ENV", "2026-12-22")).number).toBe("ENV/262700004"); // an earlier year goes on where it was
    });

    it("a sales order number for the whole institute: SOD{fy4}{seq5}", async () => {
      await saveNumberRule(db, "SALES_ORDER", rule("SOD{fy4}{seq5}", "INSTITUTE", "YEAR"));
      expect((await take("SALES_ORDER", "ENV", "2026-12-20")).number).toBe("SOD262700001");
      expect((await take("SALES_ORDER", "PPF", "2026-12-20")).number).toBe("SOD262700002");
      expect((await take("SALES_ORDER", "ENV", "2027-04-01")).number).toBe("SOD272800001");
    });

    it("every kind has its own counter, and a starting number sets the first number each time the count starts again", async () => {
      await saveNumberRule(db, "PROFORMA", rule("PI/{dept}/{yy}{seq}", "DEPARTMENT", "YEAR", { startNo: 500 }));
      expect((await take("PROFORMA", "ENV", "2026-12-20")).number).toBe("PI/ENV/26500");
      expect((await take("PROFORMA", "ENV", "2026-12-20")).number).toBe("PI/ENV/26501");
      expect((await take("PROFORMA", "ENV", "2027-04-02")).number).toBe("PI/ENV/27500");
      // raising the starting number later moves a count that is already below it up to it
      await saveNumberRule(db, "PROFORMA", rule("PI/{dept}/{yy}{seq}", "DEPARTMENT", "YEAR", { startNo: 900 }));
      expect((await take("PROFORMA", "ENV", "2026-12-20")).number).toBe("PI/ENV/26900");
    });

    it("a count that starts again every month, with the month and year in the number", async () => {
      await saveNumberRule(db, "CREDIT_NOTE", rule("CN/{dept}/{mm}{yy}/{seq3}", "DEPARTMENT", "MONTH"));
      expect((await take("CREDIT_NOTE", "ENV", "2026-12-20")).number).toBe("CN/ENV/1226/001");
      expect((await take("CREDIT_NOTE", "ENV", "2026-12-31")).number).toBe("CN/ENV/1226/002");
      expect((await take("CREDIT_NOTE", "ENV", "2027-01-01")).number).toBe("CN/ENV/0127/001");
    });

    it("a number already used in the older invoices table is skipped, so the two tables never clash", async () => {
      const customerId = await db.transaction((tx) => ensureCustomerForCompany(tx, company.id));
      await db.insert(s.invoices).values({ customerId, invoiceNumber: "ENV/262700005", invoiceDate: "2026-12-22", amount: "100.00", creditDays: 30, dueDate: "2027-01-21" });
      expect((await take("TAX_INVOICE", "ENV", "2026-12-22")).number).toBe("ENV/262700006");
    });

    it("two people at the same moment never get the same number", async () => {
      await saveNumberRule(db, "DEBIT_NOTE", rule("DN/{dept}/{fy4}{seq4}", "DEPARTMENT", "YEAR"));
      const got = await Promise.all(Array.from({ length: 6 }, () => take("DEBIT_NOTE", "ENV", "2026-12-20")));
      expect(new Set(got.map((g) => g.number)).size).toBe(6);
      expect(got.map((g) => g.seq).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it("a rule that can repeat a number is refused when it is saved, in plain words", async () => {
      await expect(saveNumberRule(db, "TAX_INVOICE", rule("{fy4}{seq5}", "DEPARTMENT", "YEAR"))).rejects.toThrow(/needs \{dept\}/);
      await expect(saveNumberRule(db, "TAX_INVOICE", rule("{dept}{seq5}", "DEPARTMENT", "YEAR"))).rejects.toThrow(/needs the year/);
      await expect(saveNumberRule(db, "TAX_INVOICE", rule("{dept}/{fy4}", "DEPARTMENT", "YEAR"))).rejects.toThrow(/exactly one running number/);
      await expect(saveNumberRule(db, "TAX_INVOICE", rule("{dept}/{fy4}{seq}{seq5}", "DEPARTMENT", "YEAR"))).rejects.toThrow(/exactly one running number/);
      await expect(saveNumberRule(db, "TAX_INVOICE", rule("{dept}/{fy5}{seq}", "DEPARTMENT", "YEAR"))).rejects.toThrow(/not a token/);
      await expect(saveNumberRule(db, "TAX_INVOICE", rule("{prefix}/{dept}/{fy4}{seq}", "DEPARTMENT", "YEAR"))).rejects.toThrow(/write the prefix/);
      await expect(saveNumberRule(db, "TAX_INVOICE", rule("{dept}/{fy4}{seq}", "DEPARTMENT", "YEAR", { startNo: 0 }))).rejects.toThrow(/between 1 and/);
      await expect(saveNumberRule(db, "TAX_INVOICE", rule("{dept}/{fy4}{seq}", "SOMETIMES", "YEAR"))).rejects.toThrow(/from the list/);
      await expect(saveNumberRule(db, "NOT_A_KIND", rule("{dept}/{fy4}{seq}", "DEPARTMENT", "YEAR"))).rejects.toThrow(/which number/);
      await expect(saveNumberRule(db, "TAX_INVOICE", rule("{dept}/".padEnd(90, "x") + "{seq}", "DEPARTMENT", "YEAR"))).rejects.toThrow(/under 80/);
      await expect(saveNumberRule(db, "TAX_INVOICE", { ...rule("{dept}/{fy4}{seq}", "DEPARTMENT", "YEAR"), prefix: "P".repeat(31) })).rejects.toThrow(/prefix under 30/);
      // the rule that was saved before is still the one in use
      expect((await take("TAX_INVOICE", "PPF", "2026-12-22")).number).toBe("PPF/262700002");
    });

    it("a pattern can be cleared again, and then nothing is numbered", async () => {
      await saveNumberRule(db, "CREDIT_NOTE", rule("", "", ""));
      await expect(take("CREDIT_NOTE", "ENV", "2026-12-20")).rejects.toThrow(/not set up yet/);
    });

    it("every change of a number rule is in History", async () => {
      const h = await history("invoice_setting", "invoicing");
      expect(h.some((x) => /tax invoice numbers are made \(pattern \{dept\}\/\{fy4\}\{seq5\}\)/.test(x.summary))).toBe(true);
      expect(h.some((x) => /credit note numbers are made \(pattern cleared\)/.test(x.summary))).toBe(true);
    });
  });

  describe("Settings > Invoicing", () => {
    it("saves what Accounts types, and says what changed in History", async () => {
      await saveInvoiceSettings(db, { ...FULL, footerLine: " Thank you ", pan: "abcde1234f", bankIfsc: "abcd0123456", gstRates: [18, 5, 18, 12.5, 0] });
      const st = await getInvoiceSettings(db);
      expect([st.pan, st.bankIfsc, st.footerLine]).toEqual(["ABCDE1234F", "ABCD0123456", "Thank you"]);
      expect(st.gstRates).toEqual([0, 5, 12.5, 18]); // sorted, without repeats
      const h = await history("invoice_setting", "invoicing");
      expect(h.some((x) => /Changed the Invoicing settings: .*PAN.*footer line.*GST rates/.test(x.summary))).toBe(true);
      const n = h.length;
      await saveInvoiceSettings(db, { ...FULL, footerLine: "Thank you", pan: "ABCDE1234F", bankIfsc: "ABCD0123456", gstRates: [0, 5, 12.5, 18] }); // nothing changed
      expect(await history("invoice_setting", "invoicing")).toHaveLength(n);
    });

    it("the month the financial year starts in is a setting: a July start restarts the count on 1 July; a January start counts by calendar year", async () => {
      await saveNumberRule(db, "DEBIT_NOTE", rule("DN/{dept}/{fy}/{seq}", "DEPARTMENT", "YEAR"));
      await saveInvoiceSettings(db, { ...FULL, fyStartMonth: 7 });
      try {
        expect((await take("DEBIT_NOTE", "FYM", "2027-06-30")).number).toBe("DN/FYM/2026-27/1");
        expect((await take("DEBIT_NOTE", "FYM", "2027-06-30")).number).toBe("DN/FYM/2026-27/2");
        expect((await take("DEBIT_NOTE", "FYM", "2027-07-01")).number).toBe("DN/FYM/2027-28/1"); // the 1st of the start month: starts again
        expect((await take("DEBIT_NOTE", "FYM", "2027-03-31")).number).toBe("DN/FYM/2026-27/3"); // March is still last year's count
        expect((await take("DEBIT_NOTE", "FYN", "2027-07-01")).number).toBe("DN/FYN/2027-28/1");
        await saveInvoiceSettings(db, { ...FULL, fyStartMonth: 1 });
        expect((await take("DEBIT_NOTE", "FYM", "2027-12-31")).number).toBe("DN/FYM/2027/1");
        expect((await take("DEBIT_NOTE", "FYM", "2028-01-01")).number).toBe("DN/FYM/2028/1");
        await saveInvoiceSettings(db, { ...FULL, fyStartMonth: 4 });
        expect((await take("DEBIT_NOTE", "FYM", "2027-04-01")).number).toBe("DN/FYM/2027-28/2"); // back to April: the 2027-28 count goes on
      } finally {
        await saveInvoiceSettings(db, FULL);
        await saveNumberRule(db, "DEBIT_NOTE", rule("", "", ""));
      }
      const log = (await history("invoice_setting", "invoicing")).map((h) => h.summary).join("|");
      expect(log).toMatch(/month the financial year starts/);
    });

    it("every field has a length limit, refused in plain words", async () => {
      const over: [keyof InvoiceSettingsInput, number][] = [
        ["bankAccountName", LIMIT.bankField], ["bankName", LIMIT.bankField], ["bankBranch", LIMIT.bankField], ["bankAccountNo", LIMIT.bankAccountNo], ["signatoryLabel", LIMIT.signatoryLabel],
        ["footerLine", LIMIT.footerLine], ["defaultPaymentTerms", LIMIT.terms], ["defaultDeliveryTerms", LIMIT.terms], ["defaultNotes", LIMIT.notes], ["taxNote", LIMIT.taxNote],
        ["declarationText", LIMIT.declaration], ["certificateText", LIMIT.certificate], ["computerGeneratedText", LIMIT.computerGenerated],
      ];
      for (const [key, max] of over) {
        const ch = key === "bankAccountNo" ? "1" : "x";
        await expect(saveInvoiceSettings(db, { ...FULL, [key]: ch.repeat(max + 1) }), key).rejects.toThrow(new RegExp(`under ${max} characters`));
        await saveInvoiceSettings(db, { ...FULL, [key]: ch.repeat(max) }); // exactly the limit is fine
      }
      await saveInvoiceSettings(db, FULL);
    });

    it("refuses a PAN or IFSC that cannot be right, a bad rounding, bad copies and bad rates", async () => {
      const bad = (extra: Partial<InvoiceSettingsInput>) => saveInvoiceSettings(db, { ...FULL, ...extra });
      await expect(bad({ pan: "12345" })).rejects.toThrow(/PAN looks wrong/);
      await expect(bad({ bankIfsc: "ABC123" })).rejects.toThrow(/IFSC code looks wrong/);
      await expect(bad({ bankAccountNo: "12 <script>" })).rejects.toThrow(/account number may only/);
      await expect(bad({ rounding: "SOMETIMES" })).rejects.toThrow(/how the grand total is rounded/);
      await expect(bad({ copies: [] })).rejects.toThrow(/at least one copy/);
      await expect(bad({ copies: ["A", "a"] })).rejects.toThrow(/same name/);
      await expect(bad({ copies: ["A", " "] })).rejects.toThrow(/needs a name/);
      await expect(bad({ copies: Array.from({ length: LIMIT.copies + 1 }, (_, i) => `Copy ${i}`) })).rejects.toThrow(/at most 6 copies/);
      await expect(bad({ copies: ["x".repeat(LIMIT.copyLabel + 1)] })).rejects.toThrow(/under 40 characters/);
      await expect(bad({ gstRates: [] })).rejects.toThrow(/at least one GST rate/);
      await expect(bad({ gstRates: [18, 101] })).rejects.toThrow(/between 0 and 100/);
      await expect(bad({ gstRates: [18, Number.NaN] })).rejects.toThrow(/between 0 and 100/);
      await expect(bad({ gstRates: [18.123] })).rejects.toThrow(/two decimal places/);
      await expect(bad({ signatoryLabel: "  " })).rejects.toThrow(/line printed under the signature/);
      await expect(bad({ remindDaysBefore: -1 })).rejects.toThrow(/before the due date/);
      await expect(bad({ remindEveryDays: 0 })).rejects.toThrow(/every 1 to 90 days/);
      for (const m of [0, 13, 4.5]) await expect(bad({ fyStartMonth: m })).rejects.toThrow(/month the financial year starts/);
      await expect(bad({ einvoiceMode: "provider" })).rejects.toThrow(/how the e-invoice details are entered/);
    });

    it("the logo, the seal and the signature must be PNG or JPG pictures uploaded with the CRM box, and never a company's NDA or certificate", async () => {
      const png = await upload("seal.png");
      const pdf = await upload("seal.pdf", "CRM", "application/pdf");
      const po = await upload("po.png", "PO");
      const nda = await upload("nda.png");
      const cert = await upload("certificate.png");
      await db.insert(s.crmNdas).values({ companyId: company.id, kind: "CUSTOMER", status: "ATTACHED", fileId: nda });
      await db.insert(s.crmCertificates).values({ companyId: company.id, kind: "MSME", number: "UDYAM-TEST-0001", fileId: cert });
      await expect(saveInvoiceSettings(db, { ...FULL, sealFileId: pdf })).rejects.toThrow(/PNG or JPG/);
      await expect(saveInvoiceSettings(db, { ...FULL, sealFileId: po })).rejects.toThrow(/could not be found/);
      await expect(saveInvoiceSettings(db, { ...FULL, signatureFileId: nda })).rejects.toThrow(/NDA or certificate/);
      await expect(saveInvoiceSettings(db, { ...FULL, signatureFileId: cert })).rejects.toThrow(/NDA or certificate/);
      await expect(saveInvoiceSettings(db, { ...FULL, sealFileId: "00000000-0000-4000-8000-000000000000" })).rejects.toThrow(/could not be found/);
      await saveInvoiceSettings(db, { ...FULL, sealFileId: png, signatureFileId: png });
      expect((await getInvoiceSettings(db)).sealFileId).toBe(png);
      await saveInvoiceSettings(db, FULL); // pictures removed again
      expect((await getInvoiceSettings(db)).sealFileId).toBeNull();
      // the logo follows the same rule
      await expect(saveInvoiceSettings(db, { ...FULL, logoFileId: pdf })).rejects.toThrow(/PNG or JPG/);
      await expect(saveInvoiceSettings(db, { ...FULL, logoFileId: po })).rejects.toThrow(/could not be found/);
      await expect(saveInvoiceSettings(db, { ...FULL, logoFileId: nda })).rejects.toThrow(/NDA or certificate/);
      await expect(saveInvoiceSettings(db, { ...FULL, logoFileId: cert })).rejects.toThrow(/NDA or certificate/);
      await saveInvoiceSettings(db, { ...FULL, logoFileId: png });
      expect((await getInvoiceSettings(db)).logoFileId).toBe(png);
      await saveInvoiceSettings(db, FULL);
      expect((await getInvoiceSettings(db)).logoFileId).toBeNull();
    });
  });

  describe("the HSN / SAC list", () => {
    const sheet = [
      { rowNo: 2, raw: { itemNo: "A-1", name: "Salt spray test", group: "env", code: "998346", uom: "NOS" } },
      { rowNo: 3, raw: { itemNo: "A-2", name: "Vibration test", group: "PPF", code: "998346" } },
      { rowNo: 4, raw: { itemNo: "A-3", name: "Steel bolts", group: "STORE-X", code: "7318" } }, // a group that is not a department here
      { rowNo: 5, raw: { itemNo: "A-4", name: "Office paper", group: "ENV" } }, // no code
      { rowNo: 6, raw: { itemNo: "A-5", name: "", group: "ENV", code: "998346" } }, // no description
      { rowNo: 7, raw: { itemNo: "A-6", name: "Salt spray test", group: "ENV", code: "998347" } }, // repeats row 2: the later one wins
    ];

    it("checking only counts what would happen and saves nothing", async () => {
      const r = await importTaxCodes(db, sheet, "WITH_CODE", true);
      expect(r).toMatchObject({ rowsRead: 6, added: 3, updated: 0, unchanged: 0, skipped: 2, unknownGroups: 1, repeated: 1, checkedOnly: true });
      expect(r.skippedSample.map(([n]) => n)).toEqual([5, 6]);
      expect(await db.select().from(s.invoiceTaxCodes)).toHaveLength(0);
    });

    it("importing adds the rows with a code; a group that is not a department is kept for any department; the later of two repeats wins", async () => {
      const r = await importTaxCodes(db, sheet, "WITH_CODE", false);
      expect(r).toMatchObject({ added: 3, skipped: 2, checkedOnly: false });
      const rows = await db.select().from(s.invoiceTaxCodes);
      expect(rows.map((x) => `${x.deptCode}|${x.name}|${x.code}|${x.uom}|${x.itemNo}|${x.source}`).sort()).toEqual(
        ["ENV|Salt spray test|998347||A-6|IMPORT", "PPF|Vibration test|998346||A-2|IMPORT", "|Steel bolts|7318||A-3|IMPORT"].sort(),
      );
      expect(rows.every((x) => x.gstRate === null && x.isActive)).toBe(true); // the sheet has no rate
    });

    it("importing the same sheet again changes nothing; a rate typed by hand and a switched-off item are never touched", async () => {
      const [row] = await db.select().from(s.invoiceTaxCodes).where(eq(s.invoiceTaxCodes.name, "Vibration test"));
      await saveTaxCode(db, { id: row.id, deptCode: "PPF", name: "Vibration test", code: "998346", uom: "", gstRate: "18", isActive: true });
      await setTaxCodeActive(db, row.id, false);
      const again = await importTaxCodes(db, sheet, "WITH_CODE", false);
      expect(again).toMatchObject({ added: 0, updated: 0, skipped: 2 });
      expect(again.unchanged).toBe(3);
      const [kept] = await db.select().from(s.invoiceTaxCodes).where(eq(s.invoiceTaxCodes.id, row.id));
      expect([kept.gstRate, kept.isActive]).toEqual(["18.00", false]);
      // a changed code in the sheet updates the code, and still leaves the rate alone; a blank cell never wipes a value
      const changed = await importTaxCodes(
        db,
        [
          { rowNo: 3, raw: { itemNo: "A-2", name: "Vibration test", group: "PPF", code: "998399" } },
          { rowNo: 4, raw: { name: "Steel bolts", group: "x", code: "" } },
        ],
        "ALL",
        false,
      );
      expect(changed).toMatchObject({ added: 0, updated: 1, unchanged: 1 });
      const [after] = await db.select().from(s.invoiceTaxCodes).where(eq(s.invoiceTaxCodes.id, row.id));
      expect([after.code, after.gstRate]).toEqual(["998399", "18.00"]);
      expect((await db.select().from(s.invoiceTaxCodes).where(eq(s.invoiceTaxCodes.name, "Steel bolts")))[0].code).toBe("7318");
    });

    it("service codes only (starting 99) leaves the goods out; every row takes the rows without a code too", async () => {
      expect(await importTaxCodes(db, [{ rowNo: 2, raw: { name: "Training course", code: "999293" } }, { rowNo: 3, raw: { name: "Machine part", code: "8483" } }], "SERVICES", true)).toMatchObject({ added: 1, skipped: 1 });
      expect(await importTaxCodes(db, [{ rowNo: 2, raw: { name: "Loose item" } }], "ALL", false)).toMatchObject({ added: 1, skipped: 0 });
      expect((await db.select().from(s.invoiceTaxCodes).where(eq(s.invoiceTaxCodes.name, "Loose item")))[0].code).toBe("");
    });

    it("typing an item by hand: a clash in the same department is refused, limits and rates are checked, a department must exist", async () => {
      const item = (extra: Partial<Parameters<typeof saveTaxCode>[1]>) => saveTaxCode(db, { deptCode: "", name: "Thing", code: "1", uom: "", gstRate: "", isActive: true, ...extra });
      await expect(item({ deptCode: "ENV", name: "Salt spray test" })).rejects.toThrow(/already has an item with this name/);
      await expect(item({ deptCode: "NOPE" })).rejects.toThrow(/choose a department/);
      await expect(item({ name: "" })).rejects.toThrow(/what the item or service is called/);
      await expect(item({ name: "x".repeat(LIMIT.taxName + 1) })).rejects.toThrow(/under 300/);
      await expect(item({ code: "99 83!" })).rejects.toThrow(/letters and numbers/);
      await expect(item({ code: "1".repeat(LIMIT.taxCode + 1) })).rejects.toThrow(/under 20/);
      await expect(item({ uom: "u".repeat(LIMIT.taxUom + 1) })).rejects.toThrow(/unit under 20/);
      await expect(item({ gstRate: "101" })).rejects.toThrow(/between 0 and 100/);
      await expect(item({ gstRate: "abc" })).rejects.toThrow(/between 0 and 100/);
      await expect(item({ id: 999999 })).rejects.toThrow(/could not be found/);
      await item({ code: "9983", uom: "NOS", gstRate: "18" });
      expect((await listTaxCodes(db, { q: "thing" })).rows[0]).toMatchObject({ code: "9983", gstRate: "18.00" });
    });

    it("the list can be searched, filtered by department and for items with no rate; and a file with too many rows is refused", async () => {
      expect((await listTaxCodes(db, { q: "998399" })).total).toBe(1);
      expect((await listTaxCodes(db, { deptCode: "ENV" })).rows.every((x) => x.deptCode === "ENV")).toBe(true);
      expect((await listTaxCodes(db, { noRate: true })).rows.every((x) => x.gstRate === null)).toBe(true);
      expect((await listTaxCodes(db, { q: "%" })).total).toBe(0); // a % is a letter to search for, not a wildcard
      await expect(importTaxCodes(db, Array.from({ length: 6001 }, (_, i) => ({ rowNo: i + 2, raw: { name: `n${i}`, code: "1" } })), "WITH_CODE", false)).rejects.toThrow(/at most 6000/);
    });

    it("the changes are in History", async () => {
      const h = await history("invoice_setting", "invoicing");
      expect(h.some((x) => /Imported the HSN \/ SAC list from a sheet: 3 added/.test(x.summary))).toBe(true);
      expect(h.some((x) => /Switched off the HSN \/ SAC item Vibration test/.test(x.summary))).toBe(true);
    });
  });

  describe("who may do what, and the module switch", () => {
    /** A signed-in person with a default role, working in every department. */
    const userAs = (role: string): CurrentUser => {
      const r = DEFAULT_ROLES.find((x) => x.name === role)!;
      const scope = { allDepartments: true, departments: [] as string[] };
      const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], scope);
      return { id: "00000000-0000-4000-8000-0000000000ee", authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, ...scope, roles: [{ id: 1, name: role }], grants } as unknown as CurrentUser;
    };

    it("only Admin, Accounts and Finance (Level 11) can change Settings > Invoicing: everyone else is refused in plain words and nothing is saved", async () => {
      const { saveInvoiceSettingsAction, saveNumberRuleAction, saveTaxCodeAction } = await import("@/lib/actions/invoicing-settings");
      const may = new Set(["Admin", "Accounts", "Level 11: Finance"]);
      for (const r of DEFAULT_ROLES) {
        current = userAs(r.name);
        const a = await saveInvoiceSettingsAction({ ...FULL, footerLine: "by a role" });
        const b = await saveNumberRuleAction("PROFORMA", { prefix: "", pattern: "PI/{dept}/{yy}{seq}", scope: "DEPARTMENT", reset: "YEAR", startNo: 900 });
        const c = await saveTaxCodeAction({ deptCode: "", name: `Item by ${r.name}`, code: "1", uom: "", gstRate: "", isActive: true });
        for (const x of [a, b, c]) {
          if (may.has(r.name)) expect(x, r.name).toMatchObject({ ok: true });
          else {
            expect(x, r.name).toMatchObject({ ok: false });
            expect((x as { message: string }).message, r.name).toMatch(/permission/);
          }
        }
      }
      current = null;
      expect(await db.select().from(s.invoiceTaxCodes).where(sql`${s.invoiceTaxCodes.name} like 'Item by %'`)).toHaveLength(3);
      await saveInvoiceSettings(db, FULL);
    });

    it("with Invoicing switched off in Settings > Modules its actions refuse in plain words, and switching it on again works", async () => {
      const { saveInvoiceSettingsAction } = await import("@/lib/actions/invoicing-settings");
      current = userAs("Accounts");
      await db.update(s.settings).set({ disabledModules: ["invoicing"] }).where(eq(s.settings.id, 1));
      try {
        const off = await saveInvoiceSettingsAction({ ...FULL, footerLine: "while off" });
        expect(off).toMatchObject({ ok: false });
        expect((off as { message: string }).message).toMatch(/switched off/);
        expect((await getInvoiceSettings(db)).footerLine).not.toBe("while off");
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      expect(await saveInvoiceSettingsAction({ ...FULL, footerLine: "" })).toMatchObject({ ok: true });
      current = null;
    });

    it("the logo, seal and signature open for Settings > Invoicing (invoicing.settings) only; nobody else, and a file nothing keeps opens for nobody", async () => {
      const pic = await upload("seal-access.png");
      const logo = await upload("logo-access.png");
      await saveInvoiceSettings(db, { ...FULL, logoFileId: logo, sealFileId: pic });
      const stranger = await upload("kept-by-nothing.png");
      const as = (roleName: string) => {
        const r = DEFAULT_ROLES.find((x) => x.name === roleName)!;
        return { id: "00000000-0000-4000-8000-0000000000ee", teamMemberId: "t", grants: buildGrants([{ scopeOwnDepartments: !!r.scopeOwnDepartments, permissions: r.permissions as string[] }], { allDepartments: true, departments: [] }) };
      };
      for (const r of DEFAULT_ROLES) {
        expect(await mayOpenFile(db, as(r.name), { id: pic, kind: "CRM" }), `${r.name}: the seal`).toBe(r.permissions.includes("invoicing.settings"));
        expect(await mayOpenFile(db, as(r.name), { id: logo, kind: "CRM" }), `${r.name}: the logo`).toBe(r.permissions.includes("invoicing.settings"));
        expect(await mayOpenFile(db, as(r.name), { id: stranger, kind: "CRM" }), `${r.name}: a file nothing keeps`).toBe(false);
      }
      expect(DEFAULT_ROLES.filter((r) => !r.permissions.includes("invoicing.settings")).length).toBeGreaterThan(0);
      await saveInvoiceSettings(db, FULL);
    });

    it("the Settings > Invoicing page loader refuses someone without invoicing.settings and shows what is still missing to someone with it", async () => {
      const { getInvoicingSettingsPage } = await import("@/lib/invoicing-data");
      current = userAs("Accounts");
      const page = await getInvoicingSettingsPage();
      expect(page.rules.map((r) => r.kind)).toEqual([...INVOICE_KINDS]);
      expect(page.rules.find((r) => r.kind === "CREDIT_NOTE")!.notice).toMatch(/not set up yet/);
      expect(page.rules.find((r) => r.kind === "TAX_INVOICE")!.notice).toBeNull();
      expect(page.taxCodes.total).toBeGreaterThan(0);
      expect(page.settings.pan).toBe("ABCDE1234F");
      current = userAs("Sales");
      await expect(getInvoicingSettingsPage()).rejects.toThrow(); // forbidden()
      current = null;
    });
  });
});
