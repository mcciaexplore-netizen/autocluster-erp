/**
 * Bulk Finance actions on the dashboard (port of the pure part of the original lib/advice/bulk-finance-actions.ts).
 * Every item goes through the same function the single-item action uses (db/payadv/finance-writer.ts); this file
 * holds the batch rules:
 *  - the item must be in the stage tab the action belongs to, else it is skipped with its current stage;
 *  - payment is only for the payment kind the person may pay (NEFT needs finance.pay_neft, Cash needs finance.pay_cash);
 *  - payment rows are validated for the whole request first; one bad row rejects the request and nothing is processed;
 *  - one item failing never rolls back the others;
 *  - at most `settings.bulkLimit` items (the original's 50 by default) per request.
 */
import { z } from "zod";
import type { StageTab } from "@/lib/payadv/pipeline";

export const BULK_ACTIONS = ["receive", "verify", "payment"] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];

/** Stage tabs each action applies to (the tab the item must be in now). The original's Advance Payment tab is not part of the Payment Desk. */
export const BULK_ACTION_TABS: Record<BulkAction, StageTab[]> = {
  receive: ["awaiting_finance"],
  verify: ["received_in_process"],
  payment: ["verified_ready_payment"],
};

export function bulkActionForTab(tab: StageTab): BulkAction | null {
  for (const action of BULK_ACTIONS) if (BULK_ACTION_TABS[action].includes(tab)) return action;
  return null;
}

/** The permission each bulk action needs on top of finance.bulk (payment is checked per row: NEFT or Cash). */
export const BULK_ACTION_PERMISSION = { receive: "finance.receive", verify: "finance.verify" } as const;

/** The original's chunk size: the browser sends this many items per request. */
export const BULK_CHUNK_SIZE = 5;

const itemSchema = z.object({
  id: z.string().uuid(),
  // payment only. NEFT: the amount paid now (partial allowed) and an optional UTR / reference, stored as the payment entry's remarks.
  amount: z.number().optional(),
  reference: z.string().trim().max(200, "Keep the UTR or reference under 200 characters.").optional(),
  // NEFT payment only: the total already paid when the person loaded the row; a different value at save time means someone else
  // recorded a payment meanwhile, so the row is skipped, never paid twice.
  expectedTotalPaid: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
});

/** Nothing in here decides time, user, organisation or stage: those come from the server. `limit` is the organisation's bulkLimit setting. */
export function bulkRequestSchema(limit: number) {
  return z
    .object({
      action: z.enum(BULK_ACTIONS),
      items: z.array(itemSchema).min(1, "Select at least one submission.").max(limit, `Select at most ${limit} submissions at a time.`),
      batchId: z.string().uuid(),
      dryRun: z.boolean().optional().default(false),
    })
    .refine((value) => new Set(value.items.map((item) => item.id)).size === value.items.length, { message: "The same submission is listed twice." });
}

export type BulkRequest = z.output<ReturnType<typeof bulkRequestSchema>>;
export type BulkItem = BulkRequest["items"][number];
export type BulkOutcome = "done" | "skipped" | "failed";
export type BulkItemResult = { id: string; reference: string; outcome: BulkOutcome; message: string };
export type BulkRowError = { id: string; reference: string; error: string };

export type BulkResponse =
  | { kind: "invalid"; errors: BulkRowError[] }
  | { kind: "checked"; skipped: BulkItemResult[] }
  | { kind: "processed"; results: BulkItemResult[] };

/** What validatePaymentRow needs of a row. */
export interface BulkLoadedRow {
  paymentMode: string;
  amount: string;
  /** The effective Basic amount (see basicAmountOf). */
  basicAmount: string | null;
  payableAmount: string | null;
  billPassedFor: string | null;
  totalPaid: string;
}

/** Audit note on the payable calculation bulk saves for an item that had none. */
export const BULK_BASIC_PAYABLE_NOTE = "payable set to basic by bulk payment, no deductions";
/** Audit note when bulk pays a Cash Voucher that had no Bill passed for. */
export const BULK_CASH_VOUCHER_AMOUNT_NOTE = "bill passed for set to the voucher amount by bulk payment, no deductions";

const rupees = (paise: number) => (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 });

/**
 * NEFT payment row check, mirroring the single action's rules (positive, at most 2 decimals, not above the remaining balance;
 * the UTR / reference is optional, as in the single form). With no saved payable calculation the cap is the Basic amount:
 * bulk pays it with no deductions. A Cash Voucher has no row input: it is paid on its saved Bill passed for (or, when none is
 * saved, on the voucher amount, which the single Mark Payment Done action also accepts).
 */
export function validatePaymentRow(row: BulkLoadedRow, item: Pick<BulkItem, "amount" | "expectedTotalPaid">): string | null {
  if (row.paymentMode !== "NEFT") return null;
  const payable = row.payableAmount ?? row.basicAmount;
  if (!payable || !(Number(payable) > 0)) return "Basic Amount is unavailable for this submission; contact Accounts before paying it.";
  if (typeof item.amount !== "number" || !Number.isFinite(item.amount) || item.amount <= 0) return "Enter an amount paid greater than 0.";
  if (Math.abs(item.amount * 100 - Math.round(item.amount * 100)) > 1e-6) return "The amount can have at most 2 decimal places.";
  const remainingPaise = Math.round(Number(payable) * 100) - Math.round(Number(row.totalPaid) * 100);
  const limit = row.payableAmount ? "the remaining" : "the Basic amount of";
  if (Math.round(item.amount * 100) > remainingPaise) return `The amount is more than ${limit} ₹ ${rupees(remainingPaise)}.`;
  if (item.expectedTotalPaid === undefined) return "Reload the page and try again.";
  return null;
}
