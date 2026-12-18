import { connection } from "next/server";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/attendance/Skeleton";
import { NotificationBell } from "@/components/attendance/host/NotificationBell";
import { AttMenu } from "@/components/attendance/shell/AttMenu";
import { AttSidebar } from "@/components/attendance/shell/AttNav";
import { AttPwa } from "@/components/attendance/pwa/AttPwa";
import { requireAdmin } from "@/lib/attendance/dal";
import { unreadNotices } from "@/lib/attendance/host-adapter";
import { pendingCountAll } from "@/lib/attendance/approvals";

/** Checks who is signed in (and what they may open) and reads the counts in the menu, so it blocks on the server: no instant-navigation validation. */
export const instant = false;
export const metadata = { title: "Attendance Admin" };

/** The frame reads the session, so it is inside <Suspense>. Approvals shows how many requests are waiting. */
async function Frame({ children }: { children: React.ReactNode }) {
  await connection();
  const user = await requireAdmin();
  const [unread, waiting] = await Promise.all([unreadNotices(user.id), pendingCountAll()]);
  return (
    <div className="flex flex-col gap-6 p-3 sm:p-5 md:flex-row md:items-start">
      <aside className="w-full shrink-0 md:sticky md:top-20 md:w-60 lg:w-64">
        <AttMenu label="Attendance Admin menu">
          <AttSidebar section="admin" roles={user.roles} badges={{ "/attendance/admin/approvals": waiting }} />
        </AttMenu>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex justify-end">
          <NotificationBell initial={unread} />
        </div>
        <div className="page-slot">{children}</div>
      </div>
      <AttPwa userId={user.id} />
    </div>
  );
}

/** Attendance Admin (HR) inside the ERP's own frame, with its sidebar. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="p-5"><PageSkeleton /></div>}>
      <Frame>{children}</Frame>
    </Suspense>
  );
}
