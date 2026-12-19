/**
 * What staff are asked when an enquiry moves into a stage (Settings > CRM > Stages lets an admin tick these per stage).
 * Plain data: safe in the browser, the server and the tests.
 *
 *   gst           the company's GST details (registered or not, and the GST number)   -- needed, the move waits for them
 *   pending       what is still pending from the customer for the project              -- needed
 *   nda           the NDA: share ACDRI's, or attach the customer's own                  -- offered, can be left for later
 *   confirmation  how the customer confirmed: PO, email or advance payment, with a note -- needed
 */
export const STAGE_ASKS = {
  gst: "GST details",
  pending: "Pending project details",
  nda: "NDA",
  confirmation: "How the customer confirmed",
} as const;
export type StageAsk = keyof typeof STAGE_ASKS;
export const STAGE_ASK_KEYS = Object.keys(STAGE_ASKS) as StageAsk[];

/** Asks that block the move until they are answered (the NDA is only offered: "NDA, if required"). */
export const BLOCKING_ASKS: StageAsk[] = ["gst", "pending", "confirmation"];

export const isStageAsk = (v: unknown): v is StageAsk => typeof v === "string" && Object.prototype.hasOwnProperty.call(STAGE_ASKS, v);

/** A list of asks, cleaned: only known ones, each once, in the usual order. */
export function cleanAsks(list: readonly unknown[] | null | undefined): StageAsk[] {
  const set = new Set((list ?? []).filter(isStageAsk));
  return STAGE_ASK_KEYS.filter((k) => set.has(k));
}

/** How the customer confirmed an enquiry (ACDRI: "PO, email confirmation or advance payment"). */
export const CONFIRMATION_KINDS = { PO: "Customer's PO", EMAIL: "Email confirmation", ADVANCE: "Advance payment" } as const;
export type ConfirmationKind = keyof typeof CONFIRMATION_KINDS;
export const isConfirmationKind = (v: unknown): v is ConfirmationKind => typeof v === "string" && Object.prototype.hasOwnProperty.call(CONFIRMATION_KINDS, v);

export const CONFIRMATION_NOTE_MIN = 5;
