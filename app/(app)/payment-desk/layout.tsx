import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { DeskShell } from "@/components/payadv/desk-shell";
import { Skeleton } from "@/components/ui/skeleton";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm={["payadv.access", "payadv.platform"]} area="Payment Desk">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <DeskShell>{children}</DeskShell>
      </Suspense>
    </AreaGate>
  );
}
