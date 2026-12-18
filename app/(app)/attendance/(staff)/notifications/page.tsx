import { NoticeList } from "@/components/attendance/NoticeList";
import { PageHeader } from "@/components/attendance/ui";
import { requireMember } from "@/lib/attendance/dal";
import { listNotices } from "@/lib/attendance/inbox";

export const instant = false;
export const metadata = { title: "Notifications · Attendance" };

/** The bell's page: everything Attendance told this person (ERP addition; the App Hub's bell was the hub's own). */
export default async function NotificationsPage() {
  const user = await requireMember();
  const notices = await listNotices(user.id);
  return (
    <>
      <PageHeader title="Notifications" subtitle="Reminders, decisions on your requests, and requests waiting for you." />
      <NoticeList notices={notices.map((n) => ({ id: n.id, title: n.title, body: n.body, link: n.link, read: n.read, at: n.createdAt.toISOString() }))} />
    </>
  );
}
