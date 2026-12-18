import { AreaGate } from "@/components/auth/area-gate";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export default function EventsLayout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm="events.view" area="Events">
      <div className="min-w-0">{children}</div>
    </AreaGate>
  );
}
