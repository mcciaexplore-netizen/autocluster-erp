import { NoticeList } from "@/components/recruitment/NoticeList";
import { PageTitle } from "@/components/recruitment/ui";
import { requireRecruiter } from "@/lib/recruitment/dal";
import { listNotices } from "@/lib/recruitment/notices";

export const instant = false;
export const metadata = { title: "Notifications · Recruitment Admin" };

/** The bell's page: everything the HR modules told this person (ERP addition; the App Hub's bell was the hub's own). */
export default async function NotificationsPage() {
  const user = await requireRecruiter();
  const notices = await listNotices(user.id);
  return (
    <div className="page-enter space-y-5">
      <PageTitle title="Notifications" subtitle="New applications, interview feedback and offer answers." />
      <NoticeList notices={notices.map((n) => ({ id: n.id, title: n.title, body: n.body, link: n.link, read: n.read, at: n.createdAt.toISOString() }))} />
    </div>
  );
}
