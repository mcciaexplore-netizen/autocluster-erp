/**
 * The two printed layouts of a test report and what a department chooses about them (Issue #52). Plain functions, no imports from the
 * database: safe in the browser, the server, the PDF and the tests.
 *
 *   SAMPLE_WISE  one report for each sample: a cover page and a results page with a boxed table for each test (the polymer lab's form).
 *   CONSOLIDATED one report for several samples and tests, with a checklist of annexures (the environmental lab's form).
 *
 * Which layout a department uses, and which cover fields it shows, are Settings > Lab work (Report layout). A department nobody has set up
 * prints the CONSOLIDATED layout. Every label here is the plain name of a field on the form; no company or person is written in this file.
 */
export const REPORT_FORMATS = ["SAMPLE_WISE", "CONSOLIDATED"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
export const DEFAULT_FORMAT: ReportFormat = "CONSOLIDATED";
export const isReportFormat = (v: unknown): v is ReportFormat => typeof v === "string" && (REPORT_FORMATS as readonly string[]).includes(v);
export const asFormat = (v: unknown): ReportFormat => (isReportFormat(v) ? v : DEFAULT_FORMAT);

/** One report's own choice of layout: empty follows its department. */
export type LayoutChoice = "" | ReportFormat;
export const asLayoutChoice = (v: unknown): LayoutChoice => (isReportFormat(v) ? v : "");

/**
 * The layout a report prints in, and the cover-field choices that go with it. A report's own choice wins; the department's field choices
 * (which cover fields it shows) belong to the department's own layout, so a report in the other layout starts from that layout's fields.
 */
export function reportFormatFor(dept: { format: ReportFormat; choices: FieldChoices }, choice: LayoutChoice): { format: ReportFormat; choices: FieldChoices } {
  return choice && choice !== dept.format ? { format: choice, choices: {} } : { format: dept.format, choices: dept.choices };
}

export const FORMAT_LABEL: Record<ReportFormat, string> = {
  SAMPLE_WISE: "Sample-wise (one report for each sample, a cover page and a results page)",
  CONSOLIDATED: "Consolidated (several samples and tests, with annexures)",
};
/** The short names, for the choice on one report. */
export const FORMAT_SHORT: Record<ReportFormat, string> = { SAMPLE_WISE: "Sample-wise", CONSOLIDATED: "Consolidated" };

// ---- The fields of the first (cover) page ------------------------------------------------------------------------------------

export const COVER_KEYS = [
  "reportNo",
  "reportDate",
  "ulrNo",
  "inwardNo",
  "invoiceNo",
  "customerName",
  "customerAddress",
  "requestRef",
  "kindAttention",
  "sampleReceived",
  "sampleDescription",
  "testRequested",
  "testName",
  "testStandard",
  "preConditioning",
  "envCondition",
  "sampleCount",
  "pageCount",
  "conclusion",
] as const;
export type CoverKey = (typeof COVER_KEYS)[number];

interface CoverField {
  label: Record<ReportFormat, string>;
  /** Shown when the department has not chosen. */
  on: Record<ReportFormat, boolean>;
  /** Always shown: the number, the date, the customer and the page count cannot be switched off. */
  fixed?: boolean;
}

const same = (s: string): Record<ReportFormat, string> => ({ SAMPLE_WISE: s, CONSOLIDATED: s });
const yes = { SAMPLE_WISE: true, CONSOLIDATED: true };

export const COVER_FIELDS: Record<CoverKey, CoverField> = {
  reportNo: { label: { SAMPLE_WISE: "Test Report No.", CONSOLIDATED: "Test Report No" }, on: yes, fixed: true },
  reportDate: { label: { SAMPLE_WISE: "Date of Report", CONSOLIDATED: "Date" }, on: yes, fixed: true },
  ulrNo: { label: { SAMPLE_WISE: "ULR No.", CONSOLIDATED: "ULR No" }, on: { SAMPLE_WISE: false, CONSOLIDATED: true } },
  inwardNo: { label: { SAMPLE_WISE: "Inward No.", CONSOLIDATED: "Inward No" }, on: { SAMPLE_WISE: false, CONSOLIDATED: true } },
  invoiceNo: { label: { SAMPLE_WISE: "Invoice No.", CONSOLIDATED: "Invoice No" }, on: yes },
  customerName: { label: { SAMPLE_WISE: "Customer's Name", CONSOLIDATED: "Customer Name" }, on: yes, fixed: true },
  customerAddress: { label: { SAMPLE_WISE: "Customer's Address", CONSOLIDATED: "Customer Address" }, on: yes, fixed: true },
  requestRef: { label: { SAMPLE_WISE: "Customer's request ref. & date", CONSOLIDATED: "Customer Request ref. & Date" }, on: yes },
  kindAttention: { label: same("Kind Attention"), on: yes },
  sampleReceived: { label: same("Sample Received on Date"), on: { SAMPLE_WISE: true, CONSOLIDATED: false } },
  sampleDescription: { label: same("Sample Description"), on: { SAMPLE_WISE: true, CONSOLIDATED: false } },
  testRequested: { label: same("Test Requested"), on: { SAMPLE_WISE: true, CONSOLIDATED: false } },
  testName: { label: same("Test Name"), on: { SAMPLE_WISE: false, CONSOLIDATED: true } },
  testStandard: { label: same("Test Standard"), on: { SAMPLE_WISE: false, CONSOLIDATED: true } },
  preConditioning: { label: same("Sample Pre - Conditioning"), on: { SAMPLE_WISE: true, CONSOLIDATED: false } },
  envCondition: { label: same("Environmental Condition"), on: yes },
  sampleCount: { label: { SAMPLE_WISE: "Number of samples", CONSOLIDATED: "Number of Test Samples" }, on: yes },
  pageCount: { label: { SAMPLE_WISE: "Number of pages", CONSOLIDATED: "Number of Test Report pages" }, on: yes, fixed: true },
  conclusion: { label: same("Test Conclusion"), on: { SAMPLE_WISE: false, CONSOLIDATED: true } },
};

/** The order of the rows. In the consolidated layout the date is not a row: it is printed at the top right of the title. */
const ORDER: Record<ReportFormat, CoverKey[]> = {
  SAMPLE_WISE: ["reportNo", "reportDate", "ulrNo", "inwardNo", "invoiceNo", "customerName", "customerAddress", "requestRef", "kindAttention", "sampleReceived", "sampleDescription", "testRequested", "testName", "testStandard", "preConditioning", "envCondition", "sampleCount", "pageCount", "conclusion"],
  CONSOLIDATED: ["reportNo", "ulrNo", "inwardNo", "invoiceNo", "customerName", "customerAddress", "kindAttention", "requestRef", "envCondition", "testRequested", "testName", "testStandard", "sampleReceived", "sampleDescription", "preConditioning", "sampleCount", "pageCount", "conclusion"],
};

/** What a department chose: a field key and whether it is shown. Only a choice that differs from the layout's own is kept. */
export type FieldChoices = Record<string, boolean>;

export const coverLabel = (key: CoverKey, format: ReportFormat) => COVER_FIELDS[key].label[format];
export const isFixedField = (key: string) => (COVER_KEYS as readonly string[]).includes(key) && !!COVER_FIELDS[key as CoverKey].fixed;
/** The fields a department may switch on or off, in the order of its layout. */
export const choosableFields = (format: ReportFormat): CoverKey[] => ORDER[format].filter((k) => !COVER_FIELDS[k].fixed);

export function isFieldOn(key: CoverKey, format: ReportFormat, choices: FieldChoices): boolean {
  const f = COVER_FIELDS[key];
  if (f.fixed) return true;
  return typeof choices[key] === "boolean" ? choices[key] : f.on[format];
}

/** The rows of the cover page, in order. */
export function coverFields(format: ReportFormat, choices: FieldChoices): CoverKey[] {
  return ORDER[format].filter((k) => isFieldOn(k, format, choices));
}

/**
 * The fields the on-screen FORM shows, in order. These are the cover rows, and for the consolidated layout also the date: it is not a numbered row
 * of the printed sheet (it is printed at the top right of the title) but it has to be filled in before the report goes for review (Issue #116), so
 * the form has a box for it, right after the report number.
 */
export function formFields(fields: readonly CoverKey[]): CoverKey[] {
  if (fields.includes("reportDate")) return [...fields];
  const at = fields.indexOf("reportNo");
  return [...fields.slice(0, at + 1), "reportDate", ...fields.slice(at + 1)];
}

/** What is saved from a department's choices: only known fields that can be switched, only true or false. */
export function cleanFieldChoices(input: unknown): FieldChoices {
  const out: FieldChoices = {};
  if (!input || typeof input !== "object") return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!(COVER_KEYS as readonly string[]).includes(k) || COVER_FIELDS[k as CoverKey].fixed) continue;
    if (typeof v === "boolean") out[k] = v;
  }
  return out;
}

/** Keeps a choice only where it differs from what the layout shows without a choice (so changing the layout later changes the rest). */
export function minimalChoices(format: ReportFormat, choices: FieldChoices): FieldChoices {
  const out: FieldChoices = {};
  for (const [k, v] of Object.entries(cleanFieldChoices(choices))) if (v !== COVER_FIELDS[k as CoverKey].on[format]) out[k] = v;
  return out;
}

// ---- Dates, signature labels -------------------------------------------------------------------------------------------------

/** 2026-12-21 (or a timestamp starting with it) as 21.12.2026, the way the printed reports show dates. Empty when there is no date. */
export function dotDate(v: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? "");
  return m ? `${m[3]}.${m[2]}.${m[1]}` : "";
}

/** The labels printed over the two signature blocks until Settings > Lab work says otherwise (one pair for each layout). */
export const SIGN_LABEL_DEFAULTS: Record<ReportFormat, { left: string; right: string }> = {
  SAMPLE_WISE: { left: "Reviewed By:", right: "Verified and Authorized By:" },
  CONSOLIDATED: { left: "Tested By", right: "Checked & Approved By" },
};

/** Which of the stored sign-off lines (Tested, Checked, Checked and approved) stand in the left and right block of each layout. */
export const SIGN_LINE_INDEX: Record<ReportFormat, { left: number; right: number }> = {
  SAMPLE_WISE: { left: 1, right: 2 },
  CONSOLIDATED: { left: 0, right: 2 },
};

/**
 * A Consolidated report prints a third block between the other two: who reviewed it (Issue #106; ISO asks that a report is tested and reviewed
 * by different people). Its word is fixed, because Settings > Lab work names only the left and the right block. The sample-wise layout
 * already prints the reviewer on its left.
 */
export const SIGN_MIDDLE: Partial<Record<ReportFormat, { index: number; label: string }>> = {
  CONSOLIDATED: { index: 1, label: "Reviewed By" },
};

/** The signature blocks as printed, left to right: each with the stored sign-off line it shows and the label over it. */
export function signBlocks<T>(format: ReportFormat, lines: readonly (T | undefined)[], labels: { left: string; right: string }): { line: T | undefined; label: string }[] {
  const at = SIGN_LINE_INDEX[format];
  const mid = SIGN_MIDDLE[format];
  return [
    { line: lines[at.left], label: labels.left },
    ...(mid ? [{ line: lines[mid.index], label: mid.label }] : []),
    { line: lines[at.right], label: labels.right },
  ];
}

/** The sample-keeping paragraph: {months} is replaced by the retention period of Settings > Lab work. */
export const keepingText = (text: string, months: number) => text.replace(/\{months\}/g, String(months));

/**
 * A paragraph with words to print bold: write two stars on each side of them (**one month**). Only matched pairs count; a lone "**" stays
 * as typed, so a stray star never swallows the rest of the paragraph.
 */
export function boldParts(text: string): { text: string; bold: boolean }[] {
  const out: { text: string; bold: boolean }[] = [];
  const re = /\*\*([^*\n]+?)\*\*/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), bold: false });
    out.push({ text: m[1], bold: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), bold: false });
  return out;
}

/** What the "Number of pages" row prints after the count (the sample-wise form writes "2 Nos"). */
export const PAGES_SUFFIX: Record<ReportFormat, string> = { SAMPLE_WISE: " Nos", CONSOLIDATED: "" };

/** The checklist of the consolidated layout always lists this many annexures; the unused ones are simply not ticked. */
export const CHECKLIST_MIN = 7;

// ---- The sample-wise test box: a grid of label and value pairs, two pairs to a row -------------------------------------------

export interface BoxCell {
  label: string;
  value: string;
}
/** What a test box prints: rows of two pairs, and (when the test has a setting of its own) the calibration date beside "Observation". */
export interface TestBoxGrid {
  rows: [BoxCell, BoxCell | null][];
  atObservation: BoxCell | null;
}
interface BoxEquipment {
  name: string;
  machineCode: string;
  calibrationDueOn: string | null;
}
/**
 * The grid of ACDRI's results page: "Date of Testing" beside the test's first setting (for example the speed of testing), "Equipment
 * Used" beside "Equipment ID", more settings two to a row, and the calibration date beside the "Observation" heading. A test with no
 * setting of its own has nothing to put beside the date, so the calibration date takes that place. Several machines are one per line.
 */
export function testBoxGrid(t: { date: string | null; equipment: BoxEquipment[]; settings: { parameter: string; value: string }[] }): TestBoxGrid {
  const lines = (pick: (e: BoxEquipment) => string) => t.equipment.map(pick).join("\n");
  const calibration: BoxCell = { label: "Calibration Due Date", value: lines((e) => dotDate(e.calibrationDueOn) || "Not set") };
  const [first, ...more] = t.settings;
  const setting = (p: { parameter: string; value: string }): BoxCell => ({ label: p.parameter, value: p.value });
  const rows: TestBoxGrid["rows"] = [
    [{ label: "Date of Testing", value: dotDate(t.date) }, first ? setting(first) : calibration],
    [{ label: "Equipment Used", value: lines((e) => e.name) }, { label: "Equipment ID", value: lines((e) => e.machineCode) }],
  ];
  for (let i = 0; i < more.length; i += 2) rows.push([setting(more[i]), more[i + 1] ? setting(more[i + 1]) : null]);
  return { rows, atObservation: first ? calibration : null };
}

// ---- Annexure 1 of the consolidated report: the equipment as the sheet shows it ----------------------------------------------

/** The three rows of the "Equipment Used" table: one column for each machine, the rows named as on ACDRI's sheet. */
export const EQUIPMENT_ROW_LABELS = ["Equipment Name", "Equipment Calibration Due Date", "Equipment Details"] as const;
export function equipmentRows(list: (BoxEquipment & { details: string })[]): { label: string; cells: string[] }[] {
  const some = list.length ? list : [{ name: "", machineCode: "", calibrationDueOn: null, details: "" }];
  const cells = [
    some.map((e) => (e.name ? `${e.name}${e.machineCode ? ` (${e.machineCode})` : ""}` : "")),
    some.map((e) => (e.name ? dotDate(e.calibrationDueOn) || "Not set" : "")),
    some.map((e) => e.details),
  ];
  return EQUIPMENT_ROW_LABELS.map((label, i) => ({ label, cells: cells[i] }));
}

// ---- The page of an annexure ---------------------------------------------------------------------------------------------------

/**
 * The title line of an annexure page and, for the sample photo, the heading the sheet prints under it ("Test Sample Photo:"). Other
 * annexures keep the title the department typed after the number.
 */
export function annexureHeading(no: number, title: string): { title: string; heading: string | null } {
  const plain = `Annexure ${no}`;
  const t = title.replace(/\s+/g, " ").trim();
  if (/^test sample photos?$/i.test(t)) return { title: plain, heading: "Test Sample Photo:" };
  return { title: t && t !== plain ? `${plain}: ${t}` : plain, heading: null };
}
