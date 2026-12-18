import { Announcements } from "@/components/attendance/admin/Announcements";
import { TodayBoardView } from "@/components/attendance/TodayBoardView";
import { Kpi, PageHeader } from "@/components/attendance/ui";
import { requireAdmin } from "@/lib/attendance/dal";
import { todayBoard } from "@/lib/attendance/overview";
import { teamsAndBranches } from "@/lib/attendance/host-adapter";
import { listAnnouncements } from "@/lib/attendance/admin";
import { isUuid } from "@/lib/attendance/att.manifest";
import { formatDayShort } from "@/lib/attendance/time";

export const instant = false;
export const metadata = { title: "Today · Attendance Admin" };

/** Today: who is not in yet, in office, WFH and on leave, filterable by team (shown only when there are teams: the ERP has none); announcements. */
export default async function AdminTodayPage({ searchParams }: PageProps<"/attendance/admin">) {
  await requireAdmin();
  const sp = await searchParams;
  const teamId = isUuid(sp.team) ? sp.team : null;
  const [board, tb, ann] = await Promise.all([todayBoard({ teamId }), teamsAndBranches(), listAnnouncements()]);
  return (
    <>
      <PageHeader
        title="Today"
        subtitle={`Attendance Admin · ${formatDayShort(board.day)}`}
        actions={
          tb.teams.length > 0 ? (
            <form className="flex flex-wrap gap-2" method="get">
              <select name="team" defaultValue={teamId ?? ""} className="input w-auto" aria-label="Team">
                <option value="">All teams</option>
                {tb.teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="btn btn-ghost btn-sm">
                Filter
              </button>
            </form>
          ) : undefined
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Not in yet" value={board.notIn.length} tone="red" />
        <Kpi label="In office" value={board.inOffice.length} tone="green" />
        <Kpi label="Remote" value={board.remote.length} tone="orange" />
        <Kpi label="On leave" value={board.onLeave.length} tone="blue" />
      </div>
      <TodayBoardView board={board} showDistance />
      <div className="mt-5">
        <Announcements items={ann} />
      </div>
    </>
  );
}
