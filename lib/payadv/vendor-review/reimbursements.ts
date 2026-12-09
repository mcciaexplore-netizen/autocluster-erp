/**
 * The Reimbursements tab of Finance: the pure parts (no database, no clock).
 *
 * Ported from the original's app/admin/reimbursements/page.tsx, components/admin/ReimbursementsView.tsx
 * and lib/admin/filters.ts (the filter fields) and lib/admin/role-scope.ts (the default Mode).
 *
 * A Reimbursement is an ordinary request (`requestType = 'REIMBURSEMENT'`): Cash behaves like a Cash
 * Voucher, Online like a NEFT Payment Advice, so every stage, colour and action is the one of the Finance
 * dashboard. This tab only lists them.
 *
 * The role-based default Mode of the original (the Payment Advice admin starts on Online, the Cash
 * Voucher admin on Cash, everyone else on All) is derived from the organisation's own role permissions:
 * `finance.pay_neft` without `finance.pay_cash` starts on Online, the other way round on Cash.
 */
import { approvalTab, parseStageTab, stageTabLabel, type FixedStageTab, type StageTab } from "../pipeline";
import { sentBackStatus } from "../send-back-status";

export const REIMBURSEMENT_PAGE_SIZE = 25;

/** Where the tab lives (the lead's links.ts has no entry for it). */
export const REIMBURSEMENTS_PATH = "/payment-desk/finance/reimbursements";

/** The name shown to people for the module (the original's reimbursement-name.ts). The organisation may rename it (request types). */
export const REIMBURSEMENT_NAME = "Staff Reimbursement";
export const REIMBURSEMENTS_NAME = "Staff Reimbursements";

/**
 * The heading of the tab. The original's wording is the plural "Staff Reimbursements"; an organisation that
 * renamed the request type (Back office) gets its own name as it wrote it.
 */
export function reimbursementsHeading(label: string | null | undefined): string {
  const own = label?.trim();
  return own && own !== REIMBURSEMENT_NAME ? own : REIMBURSEMENTS_NAME;
}

type FixedTab = Exclude<FixedStageTab, "all">;

/** The stage tabs of the original's Reimbursements tab, in its order, with its wording ("All" is last). A reimbursement is never an Advance, so there is no Advance Payment tab. */
export const REIMBURSEMENT_STAGE_TABS: readonly { tab: FixedTab; label: string }[] = [
  { tab: "waiting_authority", label: "Waiting on Authority" },
  { tab: "awaiting_finance", label: "Awaiting Finance Review" },
  { tab: "received_in_process", label: "Received & In Process" },
  { tab: "verified_ready_payment", label: "Verified - Ready for Payment" },
  { tab: "partial_payment_done", label: "Partial Payment Done" },
  { tab: "fully_payment_settled", label: "Fully Payment Settled" },
  { tab: "payment_done", label: "Payment Done (Cash)" },
  { tab: "sent_back", label: "Sent Back" },
  { tab: "rejected", label: "Rejected" },
];

export interface ReimbursementTabItem {
  tab: StageTab;
  label: string;
}

/**
 * The tab strip: the original's stage tabs, then one "Waiting on level N" tab for each extra approval
 * level the organisation's workflows put in front of a reimbursement, then "All".
 */
export function reimbursementTabs(approvalLevels: number): ReimbursementTabItem[] {
  const levels = Math.max(0, Math.min(20, Math.floor(approvalLevels) || 0));
  return [
    ...REIMBURSEMENT_STAGE_TABS,
    ...Array.from({ length: levels }, (_, i) => ({ tab: approvalTab(i + 1), label: stageTabLabel(approvalTab(i + 1)) })),
    { tab: "all" as const, label: "All" },
  ];
}

/** The tab asked for in the address; anything unknown (or a level the organisation does not have) is "All". */
export function parseReimbursementTab(raw: string | string[] | undefined, approvalLevels: number): StageTab {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const tab = parseStageTab(value);
  if (!tab) return "all";
  return reimbursementTabs(approvalLevels).some((t) => t.tab === tab) ? tab : "all";
}

export type PaymentModeFilter = "NEFT" | "CASH";

/** The filter fields of the original's list (`parseAdviceFilterParams`). Empty text means "not set". */
export interface ReimbursementFilters {
  status?: "SUBMITTED" | "SENT_BACK" | "REJECTED" | "APPROVED";
  dateFrom?: string;
  dateTo?: string;
  payee?: string;
  department?: string;
  paymentMode?: PaymentModeFilter;
  q?: string;
}

type SearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = ["SUBMITTED", "SENT_BACK", "REJECTED", "APPROVED"] as const;

/**
 * Mode a person starts on when the address does not say: the one Finance role (by permission) they hold.
 * Both payment permissions, or neither, start on "All" (undefined).
 */
export function defaultPaymentModeForPerms(perms: ReadonlySet<string> | readonly string[]): PaymentModeFilter | undefined {
  const has = (p: string) => (perms instanceof Set ? perms.has(p) : (perms as readonly string[]).includes(p));
  const neft = has("finance.pay_neft");
  const cash = has("finance.pay_cash");
  if (neft && !cash) return "NEFT";
  if (cash && !neft) return "CASH";
  return undefined;
}

/**
 * Reads the filters from the address. When `paymentMode` is not in the address at all the person's
 * default Mode applies; an explicit empty value ("?paymentMode=") means All and is respected, as in the original.
 * Invalid values (a status that is not one, a malformed date, a Mode that is not NEFT / CASH) are ignored.
 */
export function parseReimbursementFilters(sp: SearchParams, defaultMode?: PaymentModeFilter): ReimbursementFilters {
  const text = (key: string) => first(sp[key])?.trim() || undefined;
  const status = text("status");
  const dateFrom = text("dateFrom");
  const dateTo = text("dateTo");
  const rawMode = first(sp.paymentMode);
  const mode = rawMode === undefined ? defaultMode : rawMode === "NEFT" || rawMode === "CASH" ? rawMode : undefined;
  return {
    status: (STATUSES as readonly string[]).includes(status ?? "") ? (status as ReimbursementFilters["status"]) : undefined,
    dateFrom: dateFrom && ISO_DATE.test(dateFrom) ? dateFrom : undefined,
    dateTo: dateTo && ISO_DATE.test(dateTo) ? dateTo : undefined,
    payee: text("payee"),
    department: text("department"),
    paymentMode: mode,
    q: text("q"),
  };
}

/** "Cash" / "Online" (the original's MODE_LABEL). */
export const MODE_LABEL: Record<string, string> = { CASH: "Cash", NEFT: "Online" };

export function formatAmount(value: string | number): string {
  return Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2 });
}

/** The address of the list with some parameters changed (the original's queryString): empty values are removed. */
export function reimbursementsQuery(base: SearchParams, updates: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    params.set(key, Array.isArray(value) ? (value[0] ?? "") : value);
  }
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined || value === "") params.delete(key);
    else params.set(key, value);
  }
  return `?${params.toString()}`;
}

/**
 * The row highlight of the Sent Back tab: red when the submitter's edit link has expired, amber when it
 * has been sent back longer than `staleAfterDays` (`sentBackStatus`; `now` is injected).
 */
export function sentBackRowFlag(sentBackAt: Date | null, editTokenExpiresAt: Date | null, now: Date, staleAfterDays: number): "expired" | "stale" | null {
  const status = sentBackStatus(sentBackAt, editTokenExpiresAt, now, staleAfterDays);
  return status?.isExpired ? "expired" : status?.isStale ? "stale" : null;
}
