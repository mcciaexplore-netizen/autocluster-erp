import { AreaGate } from "@/components/auth/area-gate";
import { InvoicingTabs } from "@/components/invoicing/tabs";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm="invoicing.view" module="invoicing" area="Invoicing">
      <InvoicingTabs />
      {children}
    </AreaGate>
  );
}
