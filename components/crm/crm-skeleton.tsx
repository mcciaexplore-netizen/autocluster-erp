import { Skeleton } from "@/components/ui/skeleton";
import type { CrmStage } from "@/db/schema";
import { cleanAsks } from "@/lib/crm/stage-asks";
import { levelName } from "@/lib/org/authority-levels";

export function boardStage(s: CrmStage) {
  return { id: s.id, name: s.name, color: s.color, type: s.type, probability: s.probability, isFolded: s.isFolded, asks: cleanAsks(s.asks), owner: s.ownerLevel ? levelName(s.ownerLevel) : null };
}

export function CrmSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-11 w-48 rounded-xl" />
      <Skeleton className="h-12 rounded-xl" />
      {/* Clipped, so five wide placeholders never make the whole page scroll sideways while the board loads (Issue #51). */}
      <div className="flex min-w-0 gap-3 overflow-hidden">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} className="h-[60vh] w-72 shrink-0 rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
