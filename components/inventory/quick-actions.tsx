import { PackageMinus, PackagePlus, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { mayAdjustStock } from "@/lib/inventory/adjust-access";
import { Can } from "@/components/auth/permissions-provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The three big buttons: Stock received, Use stock, Adjust stock (optionally for one item). */
export function QuickActions({ itemId, big = false, className }: { itemId?: string; big?: boolean; className?: string }) {
  const q = itemId ? `&item=${itemId}` : "";
  const size = big ? "lg" : "default";
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      <Can perm="inventory.receive">
        <Button asChild size={size}>
          <Link href={`/inventory/movements/new?type=in${q}`}>
            <PackagePlus aria-hidden /> Stock received
          </Link>
        </Button>
      </Can>
      <Can perm={["inventory.use", "inventory.use_own_jobs"]}>
        <Button asChild size={size} variant="outline">
          <Link href={`/inventory/movements/new?type=out${q}`}>
            <PackageMinus aria-hidden /> Use stock
          </Link>
        </Button>
      </Can>
      <Suspense fallback={null}>
        <AdjustButton size={size} q={q} />
      </Suspense>
    </div>
  );
}

/** Only the AGM or the MD adjusts stock (Pratham's list, item 15), so nobody else is shown the button. The adjust action checks it again. */
async function AdjustButton({ size, q }: { size: "lg" | "default"; q: string }) {
  if (!(await mayAdjustStock())) return null;
  return (
    <Button asChild size={size} variant="outline">
      <Link href={`/inventory/movements/new?type=adj${q}`}>
        <SlidersHorizontal aria-hidden /> Adjust stock
      </Link>
    </Button>
  );
}
