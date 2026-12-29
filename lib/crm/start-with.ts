/**
 * "Start with" on the new-enquiry form: where a new enquiry begins.
 *   NORMAL       as always, at the board's first step (ACDRI's: Enquiry Generation)
 *   TRF          straight at Test Request Form: arriving there makes the form once, as a move there does (Quotations on)
 *   FEASIBILITY  straight at Feasibility Check
 * The last two pass over Contacted, so its two questions (GST details, what is pending) are answered on the form. The NDA never blocks.
 * Plain data: safe in the browser, the server and the tests.
 */
import type { StageAsk } from "./stage-asks";

export const START_WITH = ["NORMAL", "TRF", "FEASIBILITY"] as const;
export type StartWith = (typeof START_WITH)[number];

/** The stable key of the stage each one starts at (lib/crm/acdri-stages.ts); staff may rename the stage. */
export const START_STAGE_KEY: Record<Exclude<StartWith, "NORMAL">, string> = { TRF: "test_request_form", FEASIBILITY: "feasibility" };

export function startWithOfStage(key: string | null | undefined): StartWith {
  return key === START_STAGE_KEY.TRF ? "TRF" : key === START_STAGE_KEY.FEASIBILITY ? "FEASIBILITY" : "NORMAL";
}

/** What is asked when an enquiry starts past Contacted. */
export const START_ASKS: StageAsk[] = ["gst", "pending"];

export const PENDING_NEEDED = "Please write what is still pending, or “Nothing pending”.";
export const GST_NEEDED = "Please say whether the company is registered under GST.";
