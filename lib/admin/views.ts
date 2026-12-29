/** What the Admin pages show (Module 10, part 1): plain data, no database types. Dates are yyyy-mm-dd, money is whole paise, times are ISO text. */
import type { BlobEnv } from "@/lib/files";
import type { ReadingLine } from "./electricity";
import type { AgreementState } from "./rules";

export interface FileRef {
  id: string;
  name: string;
}

export interface PeriodRow {
  id: string;
  fromDate: string;
  toDate: string;
  monthlyRentPaise: number;
  reason: string;
}

/** One stretch of an agreement's electricity arrangement, in plain words ("₹9.50 a unit, by the meter"). */
export interface TermRow {
  id: string;
  fromDate: string;
  toDate: string;
  mode: "FIXED" | "METER";
  text: string;
  reason: string;
}

/** A request to change a rent or an electricity rate, and where it stands. */
export interface RateRequestRow {
  id: string;
  kind: "RENT" | "ELECTRICITY";
  effectiveFrom: string;
  /** What is asked, in plain words. */
  summary: string;
  narration: string;
  status: string;
  by: string;
  at: string;
  decidedAt: string | null;
  /** "First approval" or "Final approval" while it waits. */
  waitingFor: string | null;
  /** What the approver or the person who withdrew it wrote. */
  decisionReason: string | null;
  /** Asked by the signed-in person (only they can withdraw it). */
  mine: boolean;
}

export interface AgreementRow {
  id: string;
  tenantId: string;
  tenantName: string;
  spaceId: string;
  spaceName: string;
  agreementNo: string;
  startsOn: string;
  endsOn: string;
  endedOn: string | null;
  endReason: string | null;
  status: string;
  state: AgreementState;
  areaSqFt: string | null;
  /** The rent that applies today (or the last one, when none covers today). */
  rentNowPaise: number | null;
  periods: PeriodRow[];
  file: FileRef | null;
  notes: string;
  /** The electricity arrangement in force today (or the last one), in plain words; null when none is set up. */
  electricityNow: string | null;
  /** The detail page only (empty on the lists): every electricity term, the requests, and the meter readings with their units and cost. */
  terms: TermRow[];
  requests: RateRequestRow[];
  readings: ReadingLine[];
  hasMeter: boolean;
}

export interface HistoryLine {
  id: number;
  detail: string;
  reason: string | null;
  by: string;
  at: string;
}

export interface AdminHomeView {
  can: { manage: boolean; settings: boolean };
  counts: { tenants: number; runningAgreements: number; endingSoon: number; spaces: number; freeSpaces: number; ratesWaiting: number };
  /** Agreements that end within the first reminder's days, or are past their date and not ended, soonest first. */
  attention: AgreementRow[];
  today: string;
}

export interface TenantListItem {
  id: string;
  name: string;
  contactName: string;
  phone: string;
  status: string;
  agreements: { id: string; spaceName: string; state: AgreementState; rentNowPaise: number | null }[];
}
export interface TenantListView {
  can: { manage: boolean };
  tenants: TenantListItem[];
}

export interface TenantView {
  id: string;
  name: string;
  contactName: string;
  phone: string;
  email: string;
  pan: string;
  gstin: string;
  address: string;
  status: string;
}

export interface TenantDetailView {
  can: { manage: boolean; rates: boolean };
  tenant: TenantView;
  agreements: AgreementRow[];
  notes: { id: string; note: string; by: string; at: string }[];
  history: HistoryLine[];
  /** For the "add an agreement" form: the spaces that can be let. */
  spaces: { id: string; name: string; areaSqFt: string | null }[];
  uploadEnv: BlobEnv;
  today: string;
  /** The yearly rise in rent from Settings > Admin, in percent ("7.5"), or null when not decided; offered as a suggestion when a new rent is asked for. */
  yearlyRisePct: string | null;
}

export interface SpaceRow {
  id: string;
  name: string;
  areaSqFt: string | null;
  location: string;
  notes: string;
  isActive: boolean;
  /** Who has it today, if anyone. */
  tenantName: string | null;
  tenantId: string | null;
  agreementId: string | null;
}
export interface SpaceListView {
  can: { manage: boolean };
  spaces: SpaceRow[];
  history: HistoryLine[];
}
