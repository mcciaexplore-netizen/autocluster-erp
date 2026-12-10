import { stageStyleFor } from "@/lib/payadv/pipeline";
import { cn } from "@/lib/utils";

/**
 * The stage of a request as a coloured pill: the short label ("Submitted", "In Process", "Paid" ...) with
 * the full stage as its tooltip. Colour is reinforcement, the text carries the meaning. The label is the
 * one `pipelineStageInfo` gives (the standard stage names, or "Waiting on <approval level>").
 */
export function StageBadge({ label, className }: { label: string; className?: string }) {
  const style = stageStyleFor(label);
  return (
    <span title={label} className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium", style.badge, className)}>
      {style.shortLabel}
    </span>
  );
}
