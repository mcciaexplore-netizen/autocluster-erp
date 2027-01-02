/** What the rent bill screens are given (stage A3). Plain data, safe to hand to a client component. */

export interface BillRowView {
  id: string;
  agreementId: string;
  tenantId: string;
  tenant: string;
  space: string;
  /** The first day of the month billed. */
  month: string;
  docId: string;
  /** The invoice number once raised; empty for a draft. */
  number: string;
  /** DRAFT, RAISED or CANCELLED. */
  status: string;
  grandPaise: number;
  /** What the lines come to now, before tax (so a draft Accounts changed shows the changed amounts). */
  rentPaise: number;
  electricityPaise: number;
  /** Any other line on the bill, before tax. */
  otherPaise: number;
  /** Waiting for the electricity: cannot be raised yet. */
  pending: boolean;
  warnings: string[];
  receivedPaise: number;
  /** What is still owed on a raised bill (below nothing = paid more than is due). */
  balancePaise: number;
}

export interface BillsPageData {
  can: { manage: boolean; seeInvoice: boolean };
  today: string;
  month: string;
  months: { value: string; label: string }[];
  /** Why the drafts cannot be made yet (the settings), or null. */
  settingsProblem: string | null;
  /** Agreements that run in the month and have no bill row yet. */
  waiting: number;
  rows: BillRowView[];
}

export interface TenantBillingView {
  can: { manage: boolean; seeInvoice: boolean };
  company: { id: string; name: string; made: boolean } | null;
  /** The tenant's GST number and the company's are not the same: said in plain words (bills use the company's); null when they agree or the tenant has none. */
  gstWarning: string | null;
  /** Companies already in the CRM list under this tenant's name: what "Use the existing company" offers. */
  candidates: { id: string; name: string }[];
  bills: BillRowView[];
  totals: { billedPaise: number; receivedPaise: number; owedPaise: number; advancePaise: number };
}

/** The month the financial year starts in (Invoicing's own setting), for Settings > Admin > Financial year. */
export interface FinancialYearView {
  month: number;
}

export interface BillSettingsView {
  deptCode: string;
  placeOfSupplyCode: string;
  rentHsnSac: string;
  rentGstPct: string;
  electricityHsnSac: string;
  electricityGstPct: string;
  creditDays: string;
  departments: { code: string; name: string }[];
  states: { code: string; name: string }[];
}
