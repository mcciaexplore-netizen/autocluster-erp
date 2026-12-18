/**
 * The stage names the dashboards use for their filter buttons and summary cards (port of the original
 * `PIPELINE_SUMMARY_STAGES` in components/admin/PipelineSummary.tsx and `stageFilterLabel` in
 * lib/advice/dashboard-filters.ts). Advance Payment is not ported. Extra approval levels an organisation
 * adds get their own "Waiting on level N" entries (`approval_1`, `approval_2` ...), styled in the indigo family.
 *
 * Pure: no database, no React. Colours come from lib/payadv/pipeline.ts (STAGE_STYLE).
 */
import { approvalLevelOfTab, approvalTab, stageStyleFor, STAGE_FOR_TAB, APPROVAL_STAGE_STYLE, type FixedStageTab, type StageStyle, type StageTab } from "../pipeline";

export type SummaryTab = Exclude<FixedStageTab, "all">;

/** The original's stage buttons and cards, in the original order (labels as the original printed them). */
export const PIPELINE_SUMMARY_STAGES: { tab: SummaryTab; label: string }[] = [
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

export interface StageButton {
  tab: StageTab;
  label: string;
}

/** The stage buttons for an organisation whose requests have up to `levels` extra approval levels in flight: the original's list, with the "Waiting on level N" buttons after the authority's. */
export function stageButtons(levels: number): StageButton[] {
  const extra: StageButton[] = Array.from({ length: Math.max(0, levels) }, (_, i) => ({ tab: approvalTab(i + 1), label: `Waiting on level ${i + 1}` }));
  const [first, ...rest] = PIPELINE_SUMMARY_STAGES;
  return [first, ...extra, ...rest];
}

/** The filter button's name for a stage label, so a table column can name a stage exactly as the filter does ("Payment Done" is "Payment Done (Cash)"). */
export function stageFilterLabel(stageLabel: string): string {
  return PIPELINE_SUMMARY_STAGES.find(({ tab }) => STAGE_FOR_TAB[tab] === stageLabel)?.label ?? stageLabel;
}

/** The colours of a stage tab (the standard ones, or the indigo "approval level" family). */
export function tabStyle(tab: StageTab): StageStyle {
  return approvalLevelOfTab(tab) ? APPROVAL_STAGE_STYLE : stageStyleFor(STAGE_FOR_TAB[tab as SummaryTab]);
}
