import { AreaGate } from "@/components/auth/area-gate";
import { PurchaseTabs } from "@/components/purchase/chrome";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm="purchase.view" module="purchase" area="Purchase">
      <PurchaseTabs />
      {children}
    </AreaGate>
  );
}
