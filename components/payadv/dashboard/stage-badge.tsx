import { stageStyleFor } from "@/lib/payadv/pipeline";
import { cn } from "@/lib/utils";

/**
 * The stage of a request as a coloured pill (the original StageBadge): the colour reinforces, the text carries the meaning.
 * `stage` is any label the pipeline can produce (a standard stage, or "Waiting on <approval level>"); `label` replaces the
 * short text but keeps the colours. Shared by every dashboard (and Finance) so a stage always looks the same.
 */
export function StageBadge({ stage, label, className }: { stage: string; label?: string; className?: string }) {
  const style = stageStyleFor(stage);
  return (
    <span title={stage} className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium", style.badge, className)}>
      {label ?? style.shortLabel}
    </span>
  );
}
