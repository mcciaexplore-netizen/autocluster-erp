/**
 * The rows of the job card (Contract Review / Job Card, ACDRI/LAB/F-12): what each row is called, whether it is before or after the
 * contract, and where its date comes from. Dates are LINKED, not typed, wherever another module has them: the feasibility and quotation
 * dates (Modules 3 and 4), the customer's PO date, material in and out (Module 5), the day the test started and ended (Module 5's
 * "Start test" and "End test"). A row nothing is linked to takes a date typed by hand. The pending payment row waits for Module 7.
 */
export type RowStage = "PRE" | "POST";
export type RowSource = "manual" | "feasibility" | "quotation" | "po" | "materialIn" | "testStart" | "witness" | "testEnd" | "materialOut" | "report" | "payment";

export interface JobCardRowDef {
  key: string;
  label: string;
  stage: RowStage;
  source: RowSource;
}

export const JOB_CARD_ROWS: JobCardRowDef[] = [
  { key: "testing_requirement_date", label: "Testing requirement date", stage: "PRE", source: "manual" },
  { key: "feasibility_check", label: "Feasibility check", stage: "PRE", source: "feasibility" },
  { key: "quotation_date", label: "Quotation date", stage: "PRE", source: "quotation" },
  { key: "customer_po_date", label: "Customer PO date", stage: "PRE", source: "po" },
  { key: "material_in_date", label: "Material in date", stage: "PRE", source: "materialIn" },
  { key: "testing_start_date", label: "Testing start date", stage: "PRE", source: "testStart" },
  { key: "test_witness", label: "Test witness by customer, if any", stage: "POST", source: "witness" },
  { key: "testing_end_date", label: "Testing end date", stage: "POST", source: "testEnd" },
  { key: "material_outward_date", label: "Material outward date", stage: "POST", source: "materialOut" },
  { key: "testing_report", label: "Testing report", stage: "POST", source: "report" },
  { key: "pending_payment", label: "Pending payment", stage: "POST", source: "payment" },
];

export const ROW_KEYS = JOB_CARD_ROWS.map((r) => r.key);
export const isRowKey = (k: string) => ROW_KEYS.includes(k);

/** Where a linked date comes from, in plain words (shown small under the date). */
export const SOURCE_NOTE: Record<RowSource, string> = {
  manual: "typed here",
  feasibility: "from the feasibility form",
  quotation: "from the quotation",
  po: "from the Receipt of PO stage, else the confirmation date",
  materialIn: "from Material in (Projects)",
  testStart: "from \"Start test\" (Projects)",
  witness: "from the TRF answer",
  testEnd: "from \"End test\" (Projects)",
  materialOut: "from Material out (Projects)",
  report: "from the test report",
  payment: "comes with Invoices (a later module)",
};

/** What other modules know, read when the job card is shown. A date is YYYY-MM-DD in India's day; null when it is not known yet. */
export interface LinkedDates {
  feasibility: string | null;
  quotation: string | null;
  po: string | null;
  materialIn: string | null;
  testStart: string | null;
  testEnd: string | null;
  materialOut: string | null;
  /** The earliest report that was issued, or the first authorised one. */
  report: string | null;
  /** The TRF answer: whether the customer witnesses, and who. */
  witness: { witnessed: boolean; by: string } | null;
}
export const noLinks = (): LinkedDates => ({ feasibility: null, quotation: null, po: null, materialIn: null, testStart: null, testEnd: null, materialOut: null, report: null, witness: null });

export interface StoredRow {
  yes: boolean | null;
  remark: string;
  manualDate: string | null;
}

export interface RowView {
  def: JobCardRowDef;
  /** The tick: the person's choice when there is one, otherwise ticked when a date is known. */
  yes: boolean;
  /** Whether the tick was set by hand. */
  ticked: "hand" | "auto";
  date: string | null;
  /** The date is a link to another module (not editable here). */
  linked: boolean;
  remark: string;
  note: string;
  /** For rows that wait on a later module. */
  placeholder: boolean;
}

export function viewRow(def: JobCardRowDef, links: LinkedDates, stored: StoredRow | undefined): RowView {
  const s: StoredRow = stored ?? { yes: null, remark: "", manualDate: null };
  let date: string | null = null;
  let linked = true;
  let remark = s.remark;
  switch (def.source) {
    case "manual": date = s.manualDate; linked = false; break;
    case "feasibility": date = links.feasibility; break;
    case "quotation": date = links.quotation; break;
    case "po": date = links.po; break;
    case "materialIn": date = links.materialIn; break;
    case "testStart": date = links.testStart; break;
    case "testEnd": date = links.testEnd; break;
    case "materialOut": date = links.materialOut; break;
    case "report": date = links.report; break;
    case "witness": date = null; if (!remark && links.witness?.by) remark = links.witness.by; break;
    case "payment": date = null; break;
  }
  const auto = def.source === "witness" ? !!links.witness?.witnessed : def.source === "payment" ? false : !!date;
  const yes = s.yes ?? auto;
  return { def, yes, ticked: s.yes === null ? "auto" : "hand", date, linked: linked && def.source !== "witness" && def.source !== "payment", remark, note: SOURCE_NOTE[def.source], placeholder: def.source === "payment" };
}

export function viewRows(links: LinkedDates, stored: ReadonlyMap<string, StoredRow>): RowView[] {
  return JOB_CARD_ROWS.map((d) => viewRow(d, links, stored.get(d.key)));
}

/** Amendments are called A1, A2 ... ; a rework is R1, R2 ... */
export const amendLabel = (n: number) => `A${n}`;
export const reworkLabel = (n: number) => `R${n}`;
