/**
 * Approval System: historical import rules (reading old Zoho records, never inventing anything).
 * Ported 1:1 from the original App Hub tests/unit.ts (same inputs, same expected values, same names).
 * The original compares with JSON.stringify, so does this file.
 *
 * The original's "hist-hr real" checks read the real All Hr.json export (it holds staff names, so it is not in the repository) and only run
 * when its path is given in ZOHO_HR_FILE; here they are skipped the same way.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as HI from "@/lib/approvals/historical/rules";

const eq = (name: string, got: () => unknown, want: unknown) =>
  it(name, () => {
    expect(JSON.stringify(got())).toBe(JSON.stringify(want));
  });

/** Computed on first use, so a failure while building a fixture fails the tests that use it, not the whole file. */
const lazy = <T,>(make: () => T) => {
  let box: { value: T } | undefined;
  return () => (box ??= { value: make() }).value;
};

describe("approvals/historical/rules: reading old records, never inventing anything", () => {
  eq("hist: Zoho date is read as Indian time", () => HI.parseSourceDateTime("28-Oct-2026 14:49:47"), "2026-10-28T09:19:47.000Z");
  eq("hist: a date without time is midnight IST", () => HI.parseSourceDateTime("01-Apr-2026"), "2026-03-31T18:30:00.000Z");
  eq("hist: month names any case", () => HI.parseSourceDateTime("05-JUN-2025 10:37:50"), "2025-06-05T05:07:50.000Z");
  eq("hist: 31-Feb is not a date", () => HI.parseSourceDateTime("31-Feb-2026 10:00:00"), null);
  eq("hist: 25:00 is not a time", () => HI.parseSourceDateTime("01-Jan-2026 25:00:00"), null);
  eq("hist: another format is refused, not guessed", () => HI.parseSourceDateTime("2026-10-28 14:49"), null);
  eq("hist: amount with paise", () => HI.parseSourceAmount("2339508.12"), { ok: true, paise: 233950812 });
  eq("hist: amount with one decimal", () => HI.parseSourceAmount("10.5"), { ok: true, paise: 1050 });
  eq("hist: empty amount stays empty", () => HI.parseSourceAmount(""), { ok: true, paise: null });
  eq("hist: commas are refused", () => HI.parseSourceAmount("1,000.00").ok, false);
  eq("hist: a rupee sign is refused", () => HI.parseSourceAmount("₹1000").ok, false);
  eq("hist: three decimals are refused", () => HI.parseSourceAmount("1.005").ok, false);
  eq("hist: a negative is refused", () => HI.parseSourceAmount("-5").ok, false);
  const rec = (o: Record<string, unknown> = {}) => ({ Status: "Approved", Nature_of_Expenditure: "Chairs", Date_of_Request: "03-Apr-2026 16:38:19", Email: "Asha@Example.com", Category: "Office expenses ",
    DG: "07-Apr-2026 12:11:16", Recommended: "06-Apr-2026 13:31:43", Amount: "42000.00", "Category.ID": "1927", ID: "1557008", Name: "Asha Patil", ...o });
  const file = (rows: unknown[]) => JSON.stringify({ All_Expenditures: rows });
  const one = (o: Record<string, unknown> = {}) => { const r = HI.readSource(file([rec(o)])); if (!r.ok) throw new Error(r.error); return r.records[0]; };
  const a = lazy(() => one());
  eq("hist: recognised as Zoho expenditures", () => (HI.readSource(file([rec()])) as { adapter: { key: string } }).adapter.key, "zoho_expenditures");
  eq("hist: a clean record has no errors or notes", () => [a().errors, a().notes], [[], []]);
  eq("hist: fields mapped", () => [a().legacyId, a().requesterName, a().requesterEmail, a().categoryName, a().categorySourceId, a().amountPaise, a().description, a().sourceStatus, a().financialYear],
    ["1557008", "Asha Patil", "asha@example.com", "Office expenses", "1927", 4200000, "Chairs", "Approved", "2026-27"]);
  eq("hist: kept as the DG expenditure form", () => a().type, "expenditure_large");
  eq("hist: the final decision time is the DG time when the status is final", () => a().decidedAt, "2026-04-07T06:41:16.000Z");
  eq("hist: timeline in time order, with who acted only where the source says", () => a().timeline.map((t) => [t.key, t.actor]), [["submitted", "Asha Patil"], ["recommended", null], ["dg", null]]);
  eq("hist: the original text of every date and the amount is kept", () => a().sourceDates.map((f) => f.value), ["03-Apr-2026 16:38:19", "06-Apr-2026 13:31:43", "07-Apr-2026 12:11:16", "42000.00"]);
  eq("hist: the whole source record is kept", () => a().source.ID, "1557008");
  const rc = lazy(() => one({ Status: "Recommend", DG: "" }));
  eq("hist: Recommend is kept exactly, never turned into Approved", () => rc().sourceStatus, "Recommend");
  eq("hist: Recommend has no decision time", () => rc().decidedAt, null);
  eq("hist: Recommend says no DG decision is recorded", () => rc().notes.some((n) => n.includes("no final DG decision")), true);
  eq("hist: Recommend has no DG entry in its timeline", () => rc().timeline.map((t) => t.key), ["submitted", "recommended"]);
  const pend = lazy(() => one({ Status: "Pending", DG: "", Recommended: "" }));
  eq("hist: Pending is archived, not queued", () => pend().notes.some((n) => n.includes("not sent to anyone's queue")), true);
  eq("hist: Pending has only the submission", () => pend().timeline.map((t) => t.key), ["submitted"]);
  eq("hist: Approved without a DG time is noted", () => one({ DG: "" }).notes.some((n) => n.includes("no DG action time")), true);
  eq("hist: Approved without a DG time has no decision time", () => one({ DG: "" }).decidedAt, null);
  eq("hist: no amount is a note, not an error, and stays empty", () => [one({ Amount: "" }).errors, one({ Amount: "" }).amountPaise, one({ Amount: "" }).notes.includes("No amount in the source record.")], [[], null, true]);
  eq("hist: no email is a note", () => one({ Email: "" }).notes.includes("No email in the source record."), true);
  eq("hist: below ₹10,000 on the DG form is noted and kept as EXP", () => [one({ Amount: "9865.00" }).type, one({ Amount: "9865.00" }).notes.some((n) => n.includes("below ₹10,000"))], ["expenditure_large", true]);
  eq("hist: an unknown status is kept and noted", () => [one({ Status: "On hold" }).sourceStatus, one({ Status: "On hold" }).notes.some((n) => n.includes("not one of Zoho's usual"))], ["On hold", true]);
  eq("hist: a bad amount is an error", () => one({ Amount: "about 5k" }).errors.length, 1);
  eq("hist: a bad date is an error", () => one({ Date_of_Request: "yesterday" }).errors.length, 1);
  eq("hist: a bad DG time is an error", () => one({ DG: "soon" }).errors.length, 1);
  eq("hist: no ID is an error", () => one({ ID: "" }).errors.some((e) => e.includes("No ID")), true);
  eq("hist: an ID with odd characters is an error", () => one({ ID: "12; drop" }).errors.length > 0, true);
  eq("hist: no name is an error", () => one({ Name: " " }).errors.some((e) => e.includes("requester name")), true);
  eq("hist: no category is an error", () => one({ Category: "" }).errors.some((e) => e.includes("No category")), true);
  eq("hist: an object where text belongs is an error, not coerced", () => one({ Name: { x: 1 } }).errors.some((e) => e.includes("Name is not text")), true);
  eq("hist: an over-long field is an error", () => one({ Nature_of_Expenditure: "x".repeat(10_001) }).errors.some((e) => e.includes("too long")), true);
  eq("hist: a field the hub has no place for is kept", () => one({ Vendor_GSTIN: "27ABC" }).extra, [{ label: "Vendor GSTIN", value: "27ABC" }]);
  eq("hist: DG before recommendation is noted", () => one({ DG: "01-Apr-2026 10:00:00" }).notes.some((n) => n.includes("before the recommendation")), true);
  eq("hist: the same ID twice in a file: the second is an error", () => { const two = HI.readSource(file([rec(), rec()])); return two.ok && two.records.map((r) => r.errors.length); }, [0, 1]);
  eq("hist: not JSON", () => HI.readSource("{oops").ok, false);
  eq("hist: unknown layout", () => HI.readSource(JSON.stringify({ rows: [] })).ok, false);
  eq("hist: no records", () => HI.readSource(file([])).ok, false);
  eq("hist: a record that is not an object", () => HI.readSource(file(["x"])).ok && (HI.readSource(file(["x"])) as { records: { errors: string[] }[] }).records[0].errors.length, 1);
  eq("hist: over 4 MB is refused", () => HI.readSource(" ".repeat(HI.MAX_IMPORT_BYTES + 1)).ok, false);
  eq("hist: a byte-order mark is fine", () => HI.readSource("﻿" + file([rec()])).ok, true);
  eq("hist: names compare ignoring case and spaces", () => [HI.sameName("Anuja Deshpande ", "anuja  deshpande"), HI.sameName("Neeraj Thakur", "Gauri")], [true, false]);
  eq("hist: category keys ignore case and spacing", () => HI.categoryKey(" Office  Revamp "), "office revamp");
  eq("hist: the unlinked requester is nobody's id", () => HI.UNLINKED_REQUESTER_ID, "00000000-0000-0000-0000-000000000000");
});

describe("approvals/historical/rules: historical import of Zoho HR records (All Hr): no email, no employee, many without a date; nothing made up", () => {
  const hrRec = (o: Record<string, unknown> = {}) => ({ Status: "Approved", Satavisha_Natu: "21-Mar-2026 11:46:39", Date_of_Request: "", Category: "Other", DG: "26-Mar-2026 10:30:09",
    File_upload: "", Amount: "25000.00", ID: "192778000001521005", Name: "Rajnikant Gaikwad", ...o });
  const hrFile = (rows: unknown[]) => JSON.stringify({ All_Hr: rows });
  const hrOne = (o: Record<string, unknown> = {}) => { const r = HI.readSource(hrFile([hrRec(o)])); if (!r.ok) throw new Error(r.error); return r.records[0]; };
  eq("hist-hr: recognised by its structure as Zoho HR", () => { const read = HI.readSource(hrFile([hrRec()])); return read.ok && [read.adapter.key, read.adapter.form, read.adapter.requestPrefix, read.adapter.system]; }, ["zoho_hr", "hr", "HR", "zoho_creator_hr"]);
  eq("hist-hr: expenditures are still recognised as expenditures", () => (HI.readSource(JSON.stringify({ All_Expenditures: [{}] })) as { adapter: { key: string } }).adapter.key, "zoho_expenditures");
  eq("hist-hr: a file with both layouts is the first one's, not guessed from its name", () => (HI.readSource(JSON.stringify({ All_Hr: [hrRec()] })) as { adapter: { form: string } }).adapter.form, "hr");
  const u = lazy(() => hrOne());
  eq("hist-hr: an undated record still imports", () => u().errors, []);
  eq("hist-hr: becomes an HR request", () => u().type, "hr");
  eq("hist-hr: no request date is made up", () => [u().requestedAt, u().financialYear], [null, null]);
  eq("hist-hr: listed by the earliest time it records (HR stage)", () => u().listedAt, "2026-03-21T06:16:39.000Z");
  eq("hist-hr: the listing time is kept as such, never as the request date",
    () => u().sourceDates.filter((f) => f.kind === "listed_by").map((f) => [f.label, f.value]), [["Listed by", "21-Mar-2026 11:46:39"]]);
  eq("hist-hr: the missing date is noted", () => u().notes.some((n) => n.startsWith("No date of request in Zoho. The ticket is listed by the HR-stage time")), true);
  eq("hist-hr: no email, none invented", () => u().requesterEmail, "");
  eq("hist-hr: the name is kept exactly", () => u().requesterName, "Rajnikant Gaikwad");
  eq("hist-hr: amount read", () => u().amountPaise, 2500000);
  eq("hist-hr: an approved record's decision time is its DG-stage time", () => u().decidedAt, "2026-03-26T05:00:09.000Z");
  eq("hist-hr: the timeline names nobody for the HR and DG stages", () => u().timeline.map((t) => [t.key, t.actor, t.at !== null]), [["submitted", "Rajnikant Gaikwad", false], ["hr_stage", null, true], ["dg", null, true]]);
  eq("hist-hr: the stage field's name is not taken as the approver", () => u().timeline.some((t) => /satavisha/i.test(t.actor ?? "")), false);
  eq("hist-hr: a stage is not labelled approved or rejected", () => u().timeline.filter((t) => t.key !== "submitted").every((t) => !/approved|rejected/i.test(t.label)), true);
  const d = lazy(() => hrOne({ Date_of_Request: "22-Jan-2026 18:06:44", Status: "Rejected", DG: "", Amount: "" }));
  eq("hist-hr: a dated record has its date and financial year", () => [d().requestedAt, d().listedAt, d().financialYear], ["2026-01-22T12:36:44.000Z", "2026-01-22T12:36:44.000Z", "2025-26"]);
  eq("hist-hr: a dated record has no listing time", () => d().sourceDates.some((f) => f.kind === "listed_by"), false);
  eq("hist-hr: Rejected is kept exactly", () => d().sourceStatus, "Rejected");
  eq("hist-hr: a rejection's stage is not guessed, so it has no decision time", () => d().decidedAt, null);
  eq("hist-hr: the stage of a rejection is noted as unknown", () => d().notes.includes("Zoho does not record at which stage it was rejected."), true);
  eq("hist-hr: no amount stays empty, and is noted", () => [d().amountPaise, d().notes.includes("No amount in the source record.")], [null, true]);
  eq("hist-hr: a missing DG time adds no DG entry", () => d().timeline.map((t) => t.key), ["submitted", "hr_stage"]);
  const f = lazy(() => hrOne({ File_upload: "1701165739733_Trip_November_2023_.docx" }));
  eq("hist-hr: the file name is kept as a reference with no file", () => f().extra.filter((x) => x.kind === "attachment").map((x) => [x.value, x.attachmentId]), [["1701165739733_Trip_November_2023_.docx", null]]);
  eq("hist-hr: the missing file is noted", () => f().notes.some((n) => n.includes("has only its name")), true);
  const dgOnly = lazy(() => hrOne({ Satavisha_Natu: "", DG: "21-Mar-2025 09:51:59" }));
  eq("hist-hr: with no HR-stage time, listed by the DG-stage time", () => dgOnly().listedAt, "2025-03-21T04:21:59.000Z");
  eq("hist-hr: approved with no HR-stage time is noted", () => dgOnly().notes.includes("Approved in Zoho, but no HR-stage time is recorded."), true);
  const none = lazy(() => hrOne({ Satavisha_Natu: "", DG: "" }));
  eq("hist-hr: no time at all: no listing time either (the import uses its own time, said so)", () => [none().listedAt, none().sourceDates.find((x) => x.kind === "listed_by")?.value], [null, ""]);
  eq("hist-hr: a bad date is an error, not guessed", () => hrOne({ Date_of_Request: "2026-01-22" }).errors.length, 1);
  eq("hist-hr: no category is an error", () => hrOne({ Category: "" }).errors, ["No category."]);
  eq("hist-hr: no name is an error", () => hrOne({ Name: " " }).errors, ["No requester name."]);
  eq("hist-hr: an object for a field is an error, not coerced", () => hrOne({ Amount: { v: 1 } }).errors.includes("Amount is not text."), true);
  eq("hist-hr: an unknown field is kept", () => hrOne({ Remarks: "x" }).extra.map((x) => [x.label, x.value]), [["Remarks", "x"]]);
  eq("hist-hr: a repeated ID in the file is an error on the second", () => { const dup = HI.readSource(hrFile([hrRec(), hrRec()])); return dup.ok && dup.records.map((r) => r.errors.length); }, [0, 1]);
});

// The real export (12 records), when its path is given: it holds staff names, so it is not kept in the repository.
describe.skipIf(!process.env.ZOHO_HR_FILE)("approvals/historical/rules: the real All Hr export (set ZOHO_HR_FILE to the All Hr.json export to run these)", () => {
  const realText = lazy(() => readFileSync(process.env.ZOHO_HR_FILE as string, "utf8"));
  const rs = lazy(() => {
    const real = HI.readSource(realText());
    if (!real.ok) throw new Error(real.error);
    return real.records;
  });
  eq("hist-hr real: 12 records, none with errors", () => [rs().length, rs().filter((r) => r.errors.length).length], [12, 0]);
  eq("hist-hr real: 10 Approved, 2 Rejected", () => [rs().filter((r) => r.sourceStatus === "Approved").length, rs().filter((r) => r.sourceStatus === "Rejected").length], [10, 2]);
  eq("hist-hr real: 5 amounts, 7 without", () => [rs().filter((r) => r.amountPaise !== null).length, rs().filter((r) => r.amountPaise === null).length], [5, 7]);
  eq("hist-hr real: 4 dated, 8 undated (none given a date)", () => [rs().filter((r) => r.requestedAt).length, rs().filter((r) => !r.requestedAt && !r.financialYear).length], [4, 8]);
  eq("hist-hr real: every undated record has a listing time from its own stages", () => rs().filter((r) => !r.requestedAt).every((r) => r.listedAt && r.sourceDates.some((x) => x.kind === "listed_by" && x.value)), true);
  eq("hist-hr real: 5 file references", () => rs().reduce((n, r) => n + r.extra.filter((x) => x.kind === "attachment").length, 0), 5);
  eq("hist-hr real: no email anywhere", () => rs().every((r) => r.requesterEmail === ""), true);
  eq("hist-hr real: every ID kept", () => rs().map((r) => r.legacyId).filter((x) => /^1927780000\d+$/.test(x)).length, 12);
  eq("hist-hr real: 5 categories exactly as written", () => [...new Set(rs().map((r) => r.categorySourceName))].sort(), ["Celebration", "Certificate", "Expenses", "Letter Draft(Offer Letter)", "Other"]);
  it("hist-hr real: the whole record is kept", () => {
    expect(JSON.stringify(rs()[0].source)).toBe(JSON.stringify(JSON.parse(realText()).All_Hr[0]));
  });
});
