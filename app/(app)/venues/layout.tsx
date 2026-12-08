import { AreaGate } from "@/components/auth/area-gate";
import { VenueTabs } from "@/components/venues/venue-tabs";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export default function VenuesLayout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm="venues.view" area="Venues">
      <div className="min-w-0">
        <VenueTabs />
        {children}
      </div>
    </AreaGate>
  );
}
