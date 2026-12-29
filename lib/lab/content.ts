/**
 * Tidies and checks what a test report holds before it is saved: every text has a length limit (a plain message when it is too long),
 * dates are real dates, lists have a size limit. Pure: the writer also checks the uploaded photos exist.
 */
import { isRealDate } from "@/lib/validation/events";
import { LIMIT, tooLong } from "./limits";
import { coverFields, type FieldChoices, type ReportFormat } from "./report-format";
import { emptyAnnex1, emptyReportContent, type Annex1, type ObsColumn, type ObsTable, type OtherAnnex, type PhotoItem, type ReportContent, type ReportEquipment, type ReportTest, type SpecRow } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ContentError extends Error {}

const str = (v: unknown, max: number, what: string): string => {
  const s = String(v ?? "").replace(/\r\n/g, "\n").trim();
  if (s.length > max) throw new ContentError(tooLong(what, max));
  return s;
};
const date = (v: unknown, what: string): string | null => {
  const s = String(v ?? "").trim();
  if (!s) return null;
  // A day that is not on the calendar (30 Feb) is refused too, not turned into another day (Issue #116).
  if (!isRealDate(s)) throw new ContentError(`Please choose a date for ${what}.`);
  return s;
};

function photos(list: unknown, what: string): PhotoItem[] {
  const arr = Array.isArray(list) ? list : [];
  if (arr.length > 40) throw new ContentError(`Please keep ${what} to 40 photos or fewer.`);
  return arr.map((p) => {
    const x = p as Partial<PhotoItem>;
    if (!UUID.test(String(x.fileId ?? ""))) throw new ContentError("A photo could not be found. Please upload it again.");
    return { fileId: String(x.fileId), caption: str(x.caption, 200, "a photo caption") };
  });
}

function equipment(list: unknown): ReportEquipment[] {
  const arr = Array.isArray(list) ? list : [];
  if (arr.length > 20) throw new ContentError("Please keep the equipment list to 20 machines or fewer.");
  return arr.map((e) => {
    const x = e as Partial<ReportEquipment>;
    const id = String(x.facilityId ?? "");
    return {
      facilityId: UUID.test(id) ? id : null,
      name: str(x.name, LIMIT.short, "the equipment name"),
      machineCode: str(x.machineCode, 60, "the machine ID"),
      calibrationDueOn: date(x.calibrationDueOn, "the calibration due date"),
      details: str(x.details, LIMIT.line, "the equipment details"),
    };
  });
}

function spec(list: unknown): SpecRow[] {
  const arr = Array.isArray(list) ? list : [];
  if (arr.length > 60) throw new ContentError("Please keep the test specification to 60 rows or fewer.");
  return arr
    .map((r) => {
      const x = r as Partial<SpecRow>;
      return { parameter: str(x.parameter, LIMIT.short, "a parameter"), value: str(x.value, LIMIT.cell, "a value") };
    })
    .filter((r) => r.parameter || r.value);
}

const COLUMN_KEY = /^[a-z][a-z0-9_]{0,40}$/;

/** An observation table: up to 20 columns (a key each, made when missing) and up to LIMIT.rows rows; a cell is kept only under a known column. */
export function obsTable(t: unknown, what: string): ObsTable {
  const x = (t ?? {}) as Partial<ObsTable>;
  const cols = Array.isArray(x.columns) ? x.columns : [];
  if (cols.length > 20) throw new ContentError(`Please keep ${what} to 20 columns or fewer.`);
  const seen = new Set<string>();
  const columns: ObsColumn[] = cols.map((raw, i) => {
    const c = (raw ?? {}) as Partial<ObsColumn>;
    let key = COLUMN_KEY.test(String(c.key ?? "")) ? String(c.key) : `c${i + 1}`;
    if (seen.has(key)) key = `c${i + 1}_${seen.size + 1}`;
    seen.add(key);
    return { key, label: str(c.label, 100, "a column heading"), unit: str(c.unit, 30, "a column unit") };
  });
  const rowList = Array.isArray(x.rows) ? x.rows : [];
  if (rowList.length > LIMIT.rows) throw new ContentError(`Please keep ${what} to ${LIMIT.rows} rows or fewer.`);
  const rows = rowList.map((raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const c of columns) out[c.key] = str(r[c.key], LIMIT.cell, "a table value");
    return out;
  });
  return { columns, rows };
}

function tests(list: unknown): ReportTest[] {
  const arr = Array.isArray(list) ? list : [];
  if (arr.length > 10) throw new ContentError("Please keep the report to 10 tests or fewer.");
  return arr.map((raw) => {
    const x = (raw ?? {}) as Partial<ReportTest>;
    const sheet = String(x.sheetId ?? "");
    return {
      name: str(x.name, LIMIT.short, "the test name"),
      method: str(x.method, LIMIT.line, "the test method"),
      date: date(x.date, "a test"),
      equipment: equipment(x.equipment),
      settings: spec(x.settings).slice(0, 20),
      table: obsTable(x.table, "the observation table"),
      sheetId: UUID.test(sheet) ? sheet : null,
    };
  });
}

function annex1(a: unknown): Annex1 {
  const x = (a ?? {}) as Partial<Annex1>;
  const base = emptyAnnex1();
  return {
    ...base,
    date: date(x.date, "Annexure 1"),
    testName: str(x.testName, LIMIT.short, "the test name of Annexure 1"),
    equipment: equipment(x.equipment),
    spec: spec(x.spec),
    setupPhotos: photos(x.setupPhotos, "the test set-up photos"),
    observation: str(x.observation, LIMIT.text, "the test observation"),
    table: obsTable(x.table, "the test observation table"),
  };
}

function annexures(list: unknown): OtherAnnex[] {
  const arr = Array.isArray(list) ? list : [];
  if (arr.length > 20) throw new ContentError("Please keep the report to 20 more annexures or fewer.");
  return arr.map((raw, i) => {
    const x = raw as Partial<OtherAnnex>;
    const kind = x.kind === "TEXT" ? "TEXT" : x.kind === "BOTH" ? "BOTH" : "PHOTOS";
    return {
      title: str(x.title, 100, "the annexure title") || `Annexure ${i + 2}`,
      kind,
      included: x.included !== false,
      photos: kind !== "TEXT" ? photos(x.photos, "an annexure") : [],
      text: kind !== "PHOTOS" ? str(x.text, LIMIT.text, "the annexure text") : "",
    };
  });
}

/** The content as it is saved. Throws ContentError with a plain message on the first thing wrong. */
export function cleanReportContent(input: unknown): ReportContent {
  const c = (input ?? {}) as Partial<ReportContent>;
  const base = emptyReportContent();
  return {
    ...base,
    layout: c.layout === "SAMPLE_WISE" || c.layout === "CONSOLIDATED" ? c.layout : "",
    reportDate: date(c.reportDate, "the report"),
    ulrNo: str(c.ulrNo, 100, "the ULR number"),
    invoiceNo: str(c.invoiceNo, 100, "the invoice number"),
    customerName: str(c.customerName, LIMIT.short, "the customer name"),
    customerAddress: str(c.customerAddress, LIMIT.line, "the customer address"),
    kindAttention: str(c.kindAttention, LIMIT.short, "the kind attention"),
    requestRef: str(c.requestRef, LIMIT.line, "the customer's request reference"),
    requestDate: date(c.requestDate, "the customer's request"),
    envCondition: str(c.envCondition, LIMIT.line, "the environmental condition"),
    testName: str(c.testName, LIMIT.short, "the test name"),
    testStandard: str(c.testStandard, LIMIT.line, "the test standard"),
    sampleCount: str(c.sampleCount, 20, "the number of samples"),
    conclusion: str(c.conclusion, LIMIT.text, "the test conclusion"),
    placeOfIssue: str(c.placeOfIssue, 80, "the place of issue"),
    sampleDescription: str(c.sampleDescription, 1000, "the sample description"),
    testRequested: str(c.testRequested, LIMIT.line, "the test requested"),
    preConditioning: str(c.preConditioning, LIMIT.line, "the sample pre-conditioning"),
    sampleCondition: str(c.sampleCondition, LIMIT.short, "the sample condition"),
    tests: tests(c.tests),
    annex1Included: c.annex1Included !== false,
    annex1: annex1(c.annex1),
    annexures: annexures(c.annexures),
  };
}

/** Every file id a report uses (photos), for the check that they exist and are pictures. */
export function photoIdsOf(c: ReportContent): string[] {
  return [...(c.annex1?.setupPhotos ?? []), ...(c.annexures ?? []).flatMap((a) => a.photos)].map((p) => p.fileId);
}

/** What must be filled in before a report goes for review, in plain words (an empty list means it is ready). */
export function missingForReview(c: ReportContent, format: ReportFormat = "CONSOLIDATED", choices: FieldChoices = {}): string[] {
  const shown = new Set<string>(coverFields(format, choices));
  const m: string[] = [];
  if (!c.reportDate) m.push("the report date");
  if (!c.customerName) m.push("the customer name");
  // Only what the department's form shows is asked for: the polymer lab's form has no conclusion, for example.
  if (shown.has("testRequested") && !c.testRequested) m.push("the test requested");
  if (shown.has("testName") && !c.testName) m.push("the test name");
  if (shown.has("conclusion") && !c.conclusion) m.push("the test conclusion");
  return m;
}
