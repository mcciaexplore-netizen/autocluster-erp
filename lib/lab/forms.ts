/**
 * The forms of Lab work and what each shows at its foot: the document-control details (form number, issue number and date, amend number and
 * date) come from Settings > Lab work, never from the code, and start empty. Plain functions: safe in the browser, the server and the tests.
 */
export const FORM_KEYS = ["feasibility", "job_card", "report", "report_consolidated"] as const;

/** The document number the test report form starts with (Issue #52): ACDRI's format prints it in the header. Settings > Lab work can change it. */
export const DEFAULT_REPORT_FORM_NO = "ACDRI/LAB/F-11";
export type FormKey = (typeof FORM_KEYS)[number];

/**
 * A test report has its own document-control details for each printed format (MOM, Issue #52): "report" for the sample-wise format (A) and
 * "report_consolidated" for the consolidated format (B). The Document No. line at the top of a page is left out while the form number is empty.
 */
export const reportFormKey = (format: "SAMPLE_WISE" | "CONSOLIDATED"): FormKey => (format === "CONSOLIDATED" ? "report_consolidated" : "report");

/** The forms that have sign-off lines: the three above and the raw data sheet. */
export const SIGN_FORMS = ["feasibility", "job_card", "sheet", "report"] as const;
export type SignForm = (typeof SIGN_FORMS)[number];

export const FORM_TITLE: Record<FormKey, string> = {
  feasibility: "Feasibility Check",
  job_card: "Contract Review / Job Card",
  report: "Test Report",
  report_consolidated: "Test Report (consolidated format)",
};

/** What Settings > Lab work calls each form (the two report formats are told apart). */
export const FORM_SETTINGS_LABEL: Partial<Record<string, string>> = {
  report: "Test Report, sample-wise format (A)",
  report_consolidated: "Test Report, consolidated format (B)",
};
export const formSettingsLabel = (formKey: string, title: string): string => FORM_SETTINGS_LABEL[formKey] ?? title;

/** What the signature lines of each form are called and which role they follow when nothing else is chosen (Settings > Lab work). */
export const SIGNOFF_DEFAULTS: Record<SignForm, { position: number; label: string; token: string }[]> = {
  feasibility: [
    { position: 1, label: "Checked by", token: "level:5" },
    { position: 2, label: "Approved by", token: "level:4" },
  ],
  job_card: [
    { position: 1, label: "Checked by (Test Engineer)", token: "level:5" },
    { position: 2, label: "Approved by (Sr Technical Associate)", token: "level:4" },
  ],
  sheet: [
    { position: 1, label: "Tested by", token: "" },
    { position: 2, label: "Checked by", token: "level:5" },
    { position: 3, label: "Approved by", token: "level:4" },
  ],
  report: [
    { position: 1, label: "Tested by", token: "" },
    { position: 2, label: "Checked by", token: "level:5" },
    { position: 3, label: "Checked and approved by", token: "level:4" },
  ],
};

export const SIGN_FORM_LABEL: Record<SignForm, string> = { feasibility: "Feasibility form", job_card: "Job card", sheet: "Raw data sheet", report: "Test report" };

export interface ControlDetails {
  formNo: string | null;
  issueNo: string | null;
  issueDate: string | null;
  amendNo: string | null;
  amendDate: string | null;
}
export const emptyControl = (): ControlDetails => ({ formNo: null, issueNo: null, issueDate: null, amendNo: null, amendDate: null });

/** The cells of the footer, in the order of ACDRI's forms. An empty one shows a dash. */
export function controlCells(c: ControlDetails, formatDate: (d: string) => string = (d) => d): { label: string; value: string }[] {
  const v = (x: string | null) => (x && x.trim() ? x.trim() : "–");
  return [
    { label: "Form no.", value: v(c.formNo) },
    { label: "Issue no.", value: v(c.issueNo) },
    { label: "Issue date", value: c.issueDate ? formatDate(c.issueDate) : "–" },
    { label: "Amend no.", value: v(c.amendNo) },
    { label: "Amend date", value: c.amendDate ? formatDate(c.amendDate) : "–" },
  ];
}

/** True when none of the details was typed in yet (the screens then tell an admin where to write them). */
export const controlIsEmpty = (c: ControlDetails) => !c.formNo?.trim() && !c.issueNo?.trim() && !c.issueDate && !c.amendNo?.trim() && !c.amendDate;

/** The form number as the people know it, e.g. for a data sheet's title line: empty when not set. */
export const formNoOf = (c: ControlDetails) => c.formNo?.trim() ?? "";
