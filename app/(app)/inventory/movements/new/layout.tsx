import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { Skeleton } from "@/components/ui/skeleton";
import { mayAdjustStock } from "@/lib/inventory/adjust-access";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

/**
 * Only people who may record stock get this form. The AGM, who alone adjusts stock (Pratham's list, item 15), holds no stock right but
 * the right to see Inventory, so the AGM comes in on that.
 */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Gate>{children}</Gate>
    </Suspense>
  );
}

async function Gate({ children }: { children: React.ReactNode }) {
  const mayAdjust = await mayAdjustStock(); // the AGM or the MD
  return (
    <AreaGate perm={mayAdjust ? ["inventory.view"] : ["inventory.receive", "inventory.use", "inventory.use_own_jobs", "inventory.adjust"]} area="recording stock">
      {children}
    </AreaGate>
  );
}
