import { AdminNav } from "@/components/admin/ui";
import { AreaGate } from "@/components/auth/area-gate";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm="admin.view" module="admin" area="Admin" depts={ADMIN_DEPT_CODES}>
      <AdminNav />
      {children}
    </AreaGate>
  );
}
