import { connection } from "next/server";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/attendance/Skeleton";
import { NotificationBell } from "@/components/attendance/host/NotificationBell";
import { AttBottomNav, AttSidebar } from "@/components/attendance/shell/AttNav";
import { AttPwa } from "@/components/attendance/pwa/AttPwa";
import { requireMember } from "@/lib/attendance/dal";
import { unreadNotices } from "@/lib/attendance/host-adapter";
import { pendingCountFor } from "@/lib/attendance/approvals";

/** Checks who is signed in (and what they may open) and reads the counts in the menu, so it blocks on the server: no instant-navigation validation. */
export const instant = false;
export const metadata = { title: "Attendance" };

/** The frame reads the session, so it is inside <Suspense>: a sidebar from a laptop up, a bottom bar (Home, Leave, Time, More) on a phone. */
async function Frame({ children }: { children: React.ReactNode }) {
  await connection();
  const user = await requireMember();
  const [unread, waiting] = await Promise.all([unreadNotices(user.id), pendingCountFor(user.id)]);
  const badges = { "/attendance/more": waiting };
  return (
    <div className="att-has-bottom-nav flex flex-col gap-6 p-3 sm:p-5 md:flex-row md:items-start">
      <aside className="hidden w-60 shrink-0 md:sticky md:top-20 md:block lg:w-64">
        <AttSidebar section="staff" roles={user.roles} badges={badges} />
      </aside>
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex justify-end">
          <NotificationBell initial={unread} />
        </div>
        <div className="page-slot">{children}</div>
      </div>
      <AttBottomNav badges={badges} />
      <AttPwa userId={user.id} />
    </div>
  );
}

/** The staff app inside the ERP's own frame (its header and main menu), with the module's own sidebar and bell. */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="p-5"><PageSkeleton /></div>}>
      <Frame>{children}</Frame>
    </Suspense>
  );
}
