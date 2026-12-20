/**
 * Tidies and checks what a test report holds before it is saved: every text has a length limit (a plain message when it is too long),
 * dates are real dates, lists have a size limit. Pure: the writer also checks the uploaded photos exist.
 */
import { LIMIT, tooLong } from "./limits";
import { emptyAnnex1, emptyReportContent, type Annex1, type OtherAnnex, type PhotoItem, type ReportContent, type ReportEquipment, type SpecRow } from "./types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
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
  if (!DATE.test(s)) throw new ContentError(`Please choose a date for ${what}.`);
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
  };
}

function annexures(list: unknown): OtherAnnex[] {
  const arr = Array.isArray(list) ? list : [];
  if (arr.length > 20) throw new ContentError("Please keep the report to 20 more annexures or fewer.");
  return arr.map((raw, i) => {
    const x = raw as Partial<OtherAnnex>;
    const kind = x.kind === "TEXT" ? "TEXT" : "PHOTOS";
    return {
      title: str(x.title, 100, "the annexure title") || `Annexure ${i + 2}`,
      kind,
      included: x.included !== false,
      photos: kind === "PHOTOS" ? photos(x.photos, "an annexure") : [],
      text: kind === "TEXT" ? str(x.text, LIMIT.text, "the annexure text") : "",
    };
  });
}

/** The content as it is saved. Throws ContentError with a plain message on the first thing wrong. */
export function cleanReportContent(input: unknown): ReportContent {
  const c = (input ?? {}) as Partial<ReportContent>;
  const base = emptyReportContent();
  return {
    ...base,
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
    annex1Included: c.annex1Included !== false,
    annex1: annex1(c.annex1),
    annexures: annexures(c.annexures),
  };
}

/** Every file id a report uses (photos), for the check that they exist and are pictures. */
export function photoIdsOf(c: ReportContent): string[] {
  return [...c.annex1.setupPhotos, ...c.annexures.flatMap((a) => a.photos)].map((p) => p.fileId);
}

/** What must be filled in before a report goes for review, in plain words (an empty list means it is ready). */
export function missingForReview(c: ReportContent): string[] {
  const m: string[] = [];
  if (!c.reportDate) m.push("the report date");
  if (!c.customerName) m.push("the customer name");
  if (!c.testName) m.push("the test name");
  if (!c.conclusion) m.push("the test conclusion");
  return m;
}
