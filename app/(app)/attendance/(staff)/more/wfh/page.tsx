import { ClipboardList } from "lucide-react";
import { Card, PageHeader } from "@/components/attendance/ui";
import { RequestList, WfhForm } from "@/components/attendance/requests/RequestForms";
import { requireMember } from "@/lib/attendance/dal";
import { myWfh } from "@/lib/attendance/requests";
import { wfhLeaveSource } from "@/lib/attendance/leave";
import { approverName } from "@/lib/attendance/people";
import { formatDayShort, istDay } from "@/lib/attendance/time";

export const instant = false;
export const metadata = { title: "Work from home · Attendance" };

export default async function WfhPage() {
  const user = await requireMember();
  const [rows, approver, source] = await Promise.all([myWfh(user.id), approverName(user.id), wfhLeaveSource(user.id, Number(istDay().slice(0, 4)))]);
  return (
    <>
      <PageHeader title="Work from home" subtitle="Ask your manager for a day at home. An approved work-from-home day counts as a half-day leave; you still check in and out." />
      <div className="flex flex-col gap-5">
        <WfhForm today={istDay()} approver={approver} leave={source ? { typeName: source.type.name, balance: source.balance, unpaid: source.unpaid } : null} />
        <Card title="My requests" icon={ClipboardList} iconTone="grey" pad={false}>
          <RequestList kind="wfh" rows={rows.map((r) => ({ id: r.id, when: formatDayShort(r.date), detail: r.reason, status: r.status, remark: r.approverRemark }))} />
        </Card>
      </div>
    </>
  );
}
