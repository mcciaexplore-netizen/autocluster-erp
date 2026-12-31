import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { IncubationTabs } from "@/components/incubation/ui";
import { signedInUser } from "@/lib/auth/guard";
import { canIncubation } from "@/lib/incubation/access";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

/** Open to the heads of other departments too: they have the service requests sent to them. Every other page asks for the Incubation department itself. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm="incubation.view" module="incubation" area="Incubation">
      <Suspense fallback={null}>
        <Tabs />
      </Suspense>
      {children}
    </AreaGate>
  );
}

async function Tabs() {
  return <IncubationTabs all={canIncubation(await signedInUser(), "incubation.view")} />;
}
