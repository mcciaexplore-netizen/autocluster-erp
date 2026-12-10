import { AreaGate } from "@/components/auth/area-gate";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

/** Organisations: only people with ERP1's platform permission (an organisation administrator is not one). */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm="payadv.platform" area="Payment Desk organisations">
      {children}
    </AreaGate>
  );
}
