/**
 * Lab work (Module 6): the shapes kept as JSON in the database (data sheet templates, sheet values, report content). Plain types, no imports
 * from the database, so the schema, the writers, the screens, the PDFs and the tests can all use them.
 */

// ---- Data sheet templates (Settings > Lab work) -----------------------------------------------------------------------------

/** What a field holds. "equipment" is a pick from the facility list (name, machine ID, calibration due date); "signer" shows the Tested by, Checked by or Approved by of the sheet and is not typed. */
export const FIELD_TYPES = ["text", "longtext", "number", "date", "time", "equipment", "signer"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Where a new sheet takes the first value of a header field from (the person can still change it). */
export const HEADER_SOURCES = ["today", "testName", "standard", "customerName", "inwardNo", "startDate", "endDate", "reportNo", "sampleCount", "requestDate"] as const;
export type HeaderSource = (typeof HEADER_SOURCES)[number];

export const HEADER_SOURCE_LABEL: Record<HeaderSource, string> = {
  today: "Today's date",
  testName: "The job card's test name",
  standard: "The test standard (Settings > Lab work > Tests)",
  customerName: "The customer's name",
  inwardNo: "The inward number (Projects)",
  startDate: "The day the test started (Projects)",
  endDate: "The day the test ended (Projects)",
  reportNo: "The report number(s)",
  sampleCount: "The number of reports (samples)",
  requestDate: "The customer's request date",
};

/** One header or test-specific field of a data sheet. min and max are the acceptable range (a reading outside it is marked, never blocked). */
export interface TemplateField {
  key: string;
  label: string;
  type: FieldType;
  unit?: string;
  min?: number | null;
  max?: number | null;
  source?: HeaderSource | null;
}

/** A calculated column: total hours of the row, or the running total of hours down the table. */
export type ColumnCalc = "totalHours" | "cumulativeHours";

export interface TemplateColumn {
  key: string;
  label: string;
  unit?: string;
  type?: "text" | "number" | "date" | "time";
  min?: number | null;
  max?: number | null;
  calc?: ColumnCalc | null;
}

/** A table of rows the person adds: the observations, or another table of results. */
export interface TemplateTable {
  key: string;
  title: string;
  columns: TemplateColumn[];
}

export interface TemplateDefinition {
  headerFields: TemplateField[];
  testFields: TemplateField[];
  tables: TemplateTable[];
}

/** What is typed into a sheet: field values by key, and the rows of each table (cell values by column key). */
export type FieldValues = Record<string, string>;
export type SheetRowValues = Record<string, string>;
/** Equipment is a list of facility ids, kept in the sheet's header values as JSON text under the field's key. */
export type EquipmentPick = { facilityId: string };

// ---- Job card ----------------------------------------------------------------------------------------------------------------

export interface MaterialSpecField {
  label: string;
  value: string;
}

// ---- Test report -------------------------------------------------------------------------------------------------------------

export interface ReportEquipment {
  /** The facility it was picked from (kept so "refresh" can read it again); null when typed by hand. */
  facilityId: string | null;
  name: string;
  machineCode: string;
  calibrationDueOn: string | null;
  details: string;
}
export interface SpecRow {
  parameter: string;
  value: string;
}
export interface PhotoItem {
  fileId: string;
  caption: string;
}
/** One column of an observation table (taken from the test's own data sheet template; the person may correct a label). */
export interface ObsColumn {
  key: string;
  label: string;
  unit: string;
}
/** The observation table of a test: the measured columns and one row for each reading (cell values by column key). */
export interface ObsTable {
  columns: ObsColumn[];
  rows: Record<string, string>[];
}
export const emptyObsTable = (): ObsTable => ({ columns: [], rows: [] });

/**
 * One test of a sample-wise report (a box on the results page): when it was done, the machines used, the lines the test has of its own
 * (for example the speed of testing), the observation table and the test method printed in its last column.
 */
export interface ReportTest {
  name: string;
  /** The standard and year, printed in the Test Method column of every row. */
  method: string;
  date: string | null;
  equipment: ReportEquipment[];
  settings: SpecRow[];
  table: ObsTable;
  /** The data sheet the figures were read from (kept so they can be read again). */
  sheetId: string | null;
}
export const emptyReportTest = (): ReportTest => ({ name: "", method: "", date: null, equipment: [], settings: [], table: emptyObsTable(), sheetId: null });

export interface Annex1 {
  date: string | null;
  testName: string;
  equipment: ReportEquipment[];
  spec: SpecRow[];
  setupPhotos: PhotoItem[];
  observation: string;
  /** The observation as a table (read from the data sheet where possible); the free text above stays for notes. */
  table: ObsTable;
}
/** Annexure 2 onwards: photos (before and after test, functionality check, sample), free text, or both on one page. */
export interface OtherAnnex {
  title: string;
  kind: "PHOTOS" | "TEXT" | "BOTH";
  /** The tick in the list of annexures on the first page. */
  included: boolean;
  photos: PhotoItem[];
  text: string;
}

/** Everything a person edits in a report. One copy per amendment is kept (lab_report_versions). */
export interface ReportContent {
  /** This report's own layout: empty follows the department's layout (Settings > Lab work), otherwise the layout this one report prints in. */
  layout: "" | "SAMPLE_WISE" | "CONSOLIDATED";
  reportDate: string | null;
  ulrNo: string;
  /** No longer typed: the report's Invoice No. is the tax invoice raised for the job (Invoicing). Kept so reports saved before still read. */
  invoiceNo: string;
  customerName: string;
  customerAddress: string;
  kindAttention: string;
  requestRef: string;
  requestDate: string | null;
  envCondition: string;
  testName: string;
  testStandard: string;
  sampleCount: string;
  conclusion: string;
  placeOfIssue: string;
  /** Sample-wise report: the sample's name, then its dimension lines. */
  sampleDescription: string;
  testRequested: string;
  preConditioning: string;
  /** The "Sample Condition" line at the head of the results page. */
  sampleCondition: string;
  /** The tests of a sample-wise report (the boxes of the results page). */
  tests: ReportTest[];
  /** Whether the first annexure (equipment, specification, set-up photo, observation) is part of this report. */
  annex1Included: boolean;
  annex1: Annex1;
  annexures: OtherAnnex[];
}

export const emptyAnnex1 = (): Annex1 => ({ date: null, testName: "", equipment: [], spec: [], setupPhotos: [], observation: "", table: emptyObsTable() });
export const emptyReportContent = (): ReportContent => ({
  layout: "",
  reportDate: null,
  ulrNo: "",
  invoiceNo: "",
  customerName: "",
  customerAddress: "",
  kindAttention: "",
  requestRef: "",
  requestDate: null,
  envCondition: "",
  testName: "",
  testStandard: "",
  sampleCount: "",
  conclusion: "",
  placeOfIssue: "",
  sampleDescription: "",
  testRequested: "",
  preConditioning: "",
  sampleCondition: "",
  tests: [],
  annex1Included: true,
  annex1: emptyAnnex1(),
  annexures: [],
});

/** A report as stored may be older than the fields above: fill every missing part with its empty value (nothing is invented). */
export function normaliseReportContent(raw: ReportContent): ReportContent {
  const base = emptyReportContent();
  return { ...base, ...raw, tests: raw.tests ?? [], annex1: { ...emptyAnnex1(), ...(raw.annex1 ?? {}), table: raw.annex1?.table ?? emptyObsTable() }, annexures: raw.annexures ?? [] };
}

/** A sign-off line: the label, who holds the role, and a picture of the signature when one was uploaded. */
export interface SignLine {
  label: string;
  name: string;
  signature: string | null;
  /** When the person signed (an ISO time), for the lines that follow a decision. */
  at: string | null;
}
