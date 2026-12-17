import { connection } from "next/server";
import { Suspense } from "react";
import { NotificationBell } from "@/components/recruitment/host/NotificationBell";
import { MobileMenu } from "@/components/recruitment/host/MobileMenu";
import { RecSidebar } from "@/components/recruitment/RecSidebar";
import { requireRecruiter } from "@/lib/recruitment/dal";
import { unreadNotices } from "@/lib/recruitment/host-adapter";

/** Checks who is signed in (and what they may open), so it blocks on the server: no instant-navigation validation. */
export const instant = false;
export const metadata = { title: "Recruitment" };

/** The frame reads the session, so it is inside <Suspense>. */
async function Frame({ children }: { children: React.ReactNode }) {
  await connection();
  const user = await requireRecruiter();
  const unread = await unreadNotices(user.id);
  return (
    <div className="flex flex-col gap-6 p-3 sm:p-5 lg:flex-row lg:items-start">
      <aside className="w-full shrink-0 lg:sticky lg:top-20 lg:w-60">
        <MobileMenu label="Recruitment menu"><RecSidebar global={user.global} /></MobileMenu>
      </aside>
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex justify-end">
          <NotificationBell initial={unread} />
        </div>
        <div className="page-slot">{children}</div>
      </div>
    </div>
  );
}

/** Recruitment Admin (recruiters) inside the ERP's own frame, with its sidebar. (The App Hub drew its own header and bell with HubShell.) */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="p-5"><div className="glass h-40 animate-pulse" /></div>}>
      <Frame>{children}</Frame>
    </Suspense>
  );
}
