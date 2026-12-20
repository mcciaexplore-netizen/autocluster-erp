/**
 * What the Lab work screens are given: plain, serialisable shapes read by lib/lab-data.ts. No imports from the database, so the client
 * components and the PDFs can use the types.
 */
import type { ControlDetails } from "./forms";
import type { RowView } from "./jobcard";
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
  rows: FeasibilityRowView[];
  lists: { available: string[]; decision: string[] };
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
}
export interface VersionView {
  amendNo: number;
  reason: string;
  byName: string;
  at: string;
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
  invoiceNote: string;
  materialIn: string | null;
  materialOut: string | null;
  pages: number;
  testedByName: string;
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
  flow: FlowLine | null;
  outbox: ReportOutboxRow[];
  retentionOn: string | null;
  disposedAt: string | null;
  disposalNote: string | null;
  issuedAt: string | null;
  facilities: EquipmentOption[];
  ulrPrefix: string;
  siblings: { id: string; number: string; status: string }[];
  customerEmail: string;
  numberNotice: string | null;
  can: { edit: boolean; send: boolean; amend: boolean; askEdit: boolean; issue: boolean; mail: boolean; cancel: boolean; dispose: boolean; pdf: boolean; calibrationReason: boolean; withdraw: boolean };
}
