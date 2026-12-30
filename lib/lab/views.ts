/**
 * What the Lab work screens are given: plain, serialisable shapes read by lib/lab-data.ts. No imports from the database, so the client
 * components and the PDFs can use the types.
 */
import type { NablResult } from "@/lib/documents/nabl";
import type { ControlDetails } from "./forms";
import type { RowView } from "./jobcard";
import type { CoverKey, ReportFormat } from "./report-format";
import type { ReportContent, TemplateDefinition, MaterialSpecField, FieldValues, SheetRowValues } from "./types";

export interface OrgHeader {
  isoLine: string;
  orgName: string;
  letterhead: string;
  website: string;
  registeredOffice: string;
  cin: string;
}

/** One signature line: the label, the person who did it, and their signature picture when it is theirs to show. */
export interface SignView {
  label: string;
  name: string;
  signature: string | null;
  at: string | null;
  /** The person's designation (Settings > Lists), printed under the name on a test report. */
  designation?: string;
}

/**
 * How a department's test report is laid out and what it says, all from Settings > Lab work (a Lab setting that is empty falls back to the
 * Quotations header settings where there is one). The pictures are only ids here: the PDF route reads the files after checking permission.
 */
export interface ReportLayout {
  format: ReportFormat;
  /** The rows of the cover page, in order. */
  fields: CoverKey[];
  orgName: string;
  isoLine: string;
  supportLine: string;
  website: string;
  email: string;
  /** The phone and fax lines of the footer, one per line. */
  phoneLines: string;
  cin: string;
  registeredOffice: string;
  disclaimer: string;
  /** The sample-keeping paragraph, with the retention months already put in. */
  keepingText: string;
  sampleConditionDefault: string;
  trfDateLabel: string;
  signLabels: { left: string; right: string };
  logoFileId: string | null;
  sealFileId: string | null;
}

export interface ChangeView {
  id: number;
  kind: "AMENDMENT" | "REWORK";
  no: number;
  reason: string;
  byName: string;
  at: string;
}

export interface FileRef {
  id: string;
  name: string;
}

export interface DocCan {
  /** Fill in / change the form. */
  edit: boolean;
  /** Check it (not the person who prepared it). */
  check: boolean;
  approve: boolean;
  sendBack: boolean;
}

export interface DocHead {
  status: "DRAFT" | "CHECKED" | "APPROVED";
  amendNo: number;
  preparedByName: string;
  checkedByName: string | null;
  checkedAt: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
}

// ---- Feasibility ------------------------------------------------------------------------------------------------------------------------

export interface FeasibilityRowView {
  scopeOfWork: string;
  technicalRequirement: string;
  capabilityAvailable: string;
  capabilityDetails: string;
  capabilitySpecification: string;
  specialRequirements: string;
  /** This part goes to a vendor. */
  withVendor: boolean;
  drawing: FileRef | null;
}
export interface FeasibilityView extends DocHead {
  id: string;
  leadId: string;
  leadNo: string;
  projectId: string | null;
  formDate: string;
  deptCode: string | null;
  deptName: string;
  quotationNo: string;
  customerName: string;
  customerAddress: string;
  contactPerson: string;
  contactNumber: string;
  email: string;
  technicalRequirement: string;
  isOutsourced: boolean;
  decision: string;
  reason: string;
  reasonNote: string;
  rows: FeasibilityRowView[];
  lists: { available: string[]; decision: string[]; reason: string[] };
  departments: { code: string; name: string }[];
  org: OrgHeader;
  control: ControlDetails;
  signs: SignView[];
  changes: ChangeView[];
  can: DocCan;
}

// ---- Job card -----------------------------------------------------------------------------------------------------------------------------

export interface JobCardRowShown extends Omit<RowView, "def"> {
  key: string;
  label: string;
  stage: "PRE" | "POST";
  source: string;
}
export interface JobCardView extends DocHead {
  id: string;
  projectId: string;
  projectRef: string;
  projectOutsourced: boolean;
  deptCode: string | null;
  cardDate: string;
  quotationNo: string;
  inwardNo: string;
  customerName: string;
  testName: string;
  reportNo: string;
  reworkNo: number;
  reworkRemarks: string | null;
  rows: JobCardRowShown[];
  materialSpec: MaterialSpecField[];
  files: { id: string; label: string; name: string }[];
  tests: { name: string; standard: string }[];
  sheets: { id: string; testName: string; template: string; status: string }[];
  reports: { id: string; number: string; status: string }[];
  org: OrgHeader;
  control: ControlDetails;
  signs: SignView[];
  changes: ChangeView[];
  can: DocCan & { rework: boolean; makeSheet: boolean; makeReport: boolean };
  templates: { id: string; name: string }[];
  numberNotice: string | null;
}

// ---- Data sheet ---------------------------------------------------------------------------------------------------------------------------

export interface EquipmentOption {
  id: string;
  name: string;
  machineCode: string;
  calibrationDueOn: string | null;
  deptCode: string;
}
export interface SheetView extends Omit<DocHead, "preparedByName"> {
  id: string;
  cardId: string;
  projectId: string;
  projectRef: string;
  deptCode: string | null;
  testName: string;
  templateName: string;
  definition: TemplateDefinition;
  headerValues: FieldValues;
  testValues: FieldValues;
  rows: Record<string, SheetRowValues[]>;
  testedByName: string;
  equipment: EquipmentOption[];
  equipmentChoices: EquipmentOption[];
  testDate: string;
  org: OrgHeader;
  control: ControlDetails;
  signs: SignView[];
  changes: ChangeView[];
  can: DocCan;
}

// ---- Test report --------------------------------------------------------------------------------------------------------------------------

export interface FlowLine {
  requestId: string;
  kind: "REVIEW" | "EDIT";
  stage: string;
  waitingFor: string;
  /** The person may decide it now. */
  mine: boolean;
}
export interface ReportOutboxRow {
  id: string;
  toEmail: string;
  subject: string;
  body: string;
  status: string;
  createdAt: string;
  /** The version of the report the email goes with. */
  amendNo: number;
}
export interface VersionView {
  amendNo: number;
  reason: string;
  byName: string;
  at: string;
  /** When it was issued, and when a later amendment was issued in its place (Issue #97). */
  issuedAt: string | null;
  supersededAt: string | null;
}
export interface ReportView {
  id: string;
  cardId: string;
  projectId: string;
  projectRef: string;
  deptCode: string | null;
  number: string;
  sampleLetter: string;
  status: string;
  shownStatus: string;
  amendNo: number;
  content: ReportContent;
  inwardNo: string;
  /** The tax invoices raised for the job (Invoicing), comma-separated; empty until one exists. Looked up each time, never stored on the report. */
  invoiceNos: string;
  materialIn: string | null;
  materialOut: string | null;
  pages: number;
  testedByName: string;
  /** Who may be printed as "Reviewed By" (the dialog when the report is sent for review) and who is chosen to begin with. */
  reviewerChoices: { id: string; name: string; kind: "ASSISTANT" | "HEAD" }[];
  reviewerDefault: string | null;
  signs: SignView[];
  calibrationProblems: string[];
  calibrationNote: string | null;
  calibrationNoteBy: string | null;
  /** The amendment number the reason was recorded for (an amendment needs a reason of its own). */
  calibrationNoteFor: number | null;
  /** Settings > Lab work: may a report go ahead with an expired calibration when the authoriser records why? */
  allowExpiredCalibration: boolean;
  /** Maintenance is on and its policy is Block: a machine without a valid calibration cannot be used, whatever Settings > Lab work says. */
  maintenanceBlock: boolean;
  org: OrgHeader;
  control: ControlDetails;
  versions: VersionView[];
  viewingVersion: number | null;
  /** The version the customer holds (null: not issued yet), and the version the PDF button gives (null: the report as it is now). */
  issuedAmendNo: number | null;
  pdfVersion: number | null;
  /** The version this view shows has not been issued: its PDF carries a "Not issued" mark (a draft, a report in review or waiting to be issued, an amendment being prepared). */
  notIssued: boolean;
  /** The file the Print and PDF buttons give is not issued either (the report has no issued version yet, or the earlier version viewed was never issued). */
  pdfNotIssued: boolean;
  /** On an amendment: the issued version it replaces ("This report replaces report no. ..."). */
  replaces: { amendNo: number; issuedOn: string | null } | null;
  /** The version shown was replaced by a later amendment that was issued: kept, but not sent any more. */
  supersededOn: string | null;
  /** The lab's NABL scope against this report's tests (Module 11): as it stood when the version was issued, else as it stands now. Null: nothing about it is printed. */
  nabl: NablResult | null;
  /** The NABL mark of Settings > Documents, when every test is covered. */
  nablMarkFileId: string | null;
  flow: FlowLine | null;
  outbox: ReportOutboxRow[];
  retentionOn: string | null;
  disposedAt: string | null;
  disposalNote: string | null;
  issuedAt: string | null;
  facilities: EquipmentOption[];
  ulrPrefix: string;
  siblings: { id: string; number: string; status: string }[];
  /** How this department's report is laid out and what it says. */
  layout: ReportLayout;
  /** The layout of the report's department (Settings > Lab work) and this report's own choice ("" follows the department). */
  deptFormat: ReportFormat;
  layoutChoice: "" | ReportFormat;
  /** The data sheets of the job, for "read the figures from a data sheet". */
  sheets: { id: string; testName: string; template: string; status: string }[];
  /** The day the report was issued (India's day), for "Date of Issue". */
  issuedOn: string | null;
  customerEmail: string;
  numberNotice: string | null;
  can: { chooseLayout: boolean; edit: boolean; send: boolean; amend: boolean; askEdit: boolean; issue: boolean; mail: boolean; cancel: boolean; dispose: boolean; pdf: boolean; calibrationReason: boolean; withdraw: boolean };
}
