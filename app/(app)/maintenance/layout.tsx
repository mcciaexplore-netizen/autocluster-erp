import { AreaGate } from "@/components/auth/area-gate";
import { MaintenanceNav } from "@/components/maintenance/ui";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm="maintenance.view" module="maintenance" area="Maintenance">
      <MaintenanceNav />
      {children}
    </AreaGate>
  );
}
