import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { GiveAccess } from "@/components/hr-link/GiveAccess";
import { HubAddRow } from "@/components/hr-link/HubAddRow";
import { PageHeader } from "@/components/common/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { need } from "@/lib/auth/guard";
import { loadHub, type HubCard, type HubPerson } from "@/lib/hr-link/hub";
import { hoursLabel } from "@/lib/hr-link/hub-rules";
import { moduleOn } from "@/lib/module-switches";
import { notFound } from "next/navigation";

/** Reads who is signed in and the live numbers of every module, so it blocks on the server: no instant-navigation validation. */
export const instant = false;
export const metadata: Metadata = { title: "ERP modules in HR Studio" };

/**
 * HR Studio's "ERP modules" tab (shown in HR Studio's frame, see components/hr-link): HR Studio holds the people, and this page lays what the
 * other ERP1 modules know about them next to the employee list. It only reads, except for "Add to HR Studio" on ERP people HR Studio does not
 * know yet. Same door as the Attendance admin tab: Attendance Admin (HR) and the ERP Admin.
 */
async function Overview() {
  await connection();
  // Settings > Modules: the overview belongs to HR Studio and Attendance; with either off it doesn't exist.
  if (!(await moduleOn("hr")) || !(await moduleOn("attendance"))) notFound();
  const me = await need(["attendance.admin", "users.manage"]);
  const hub = await loadHub(me);
  const dash = <span className="text-muted-foreground">–</span>;
  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="All modules, one people list"
        description="HR Studio is the master for people. Each module below keeps its own work, and this page shows what it knows about each HR Studio employee."
      />

      <section aria-label="Modules" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {hub.cards.map((c) => (
          <ModuleCard key={c.key} card={c} />
        ))}
      </section>

      {hub.hr.ok ? (
        <>
          {hub.access ? <GiveAccess preview={hub.access} /> : null}
          <section aria-label="People across modules" className="mt-10">
            <h2 className="font-title text-2xl text-primary">People across modules</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {hub.people.length} employees. A person is matched to their ERP records by the same email, or by a name that only one person has. “Today” and “This month” come from Attendance; leave is this year’s approved days.
            </p>
            <div className="mt-4 overflow-x-auto rounded-2xl border bg-card">
              <table className="w-full min-w-[56rem] text-left text-sm">
                <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Employee</th>
                    <th className="px-3 py-2.5 font-semibold">ERP login</th>
                    <th className="px-3 py-2.5 font-semibold">Today</th>
                    <th className="px-3 py-2.5 font-semibold">This month (present / absent / late / leave)</th>
                    <th className="px-3 py-2.5 font-semibold">Leave this year</th>
                    {hub.showCrm ? <th className="px-3 py-2.5 font-semibold">Open enquiries</th> : null}
                    {hub.showPlanning ? <th className="px-3 py-2.5 font-semibold">Open jobs</th> : null}
                    {hub.showPlanning ? <th className="px-3 py-2.5 font-semibold">Machine time this month</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {hub.people.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">
                        HR Studio has no employees yet.
                      </td>
                    </tr>
                  ) : null}
                  {hub.people.map((p) => (
                    <PersonRow key={p.employeeId} p={p} dash={dash} showCrm={hub.showCrm} showPlanning={hub.showPlanning} />
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-label="In ERP but not in HR Studio" className="mt-10">
            <h2 className="font-title text-2xl text-primary">In ERP, not in HR Studio</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              ERP people with no matching HR Studio employee. Add them here so HR Studio stays the one list of people: nothing is created until you press Add, and no HR Studio login or pay is set.
            </p>
            {hub.notInHr.length === 0 ? (
              <p className="mt-4 rounded-2xl border bg-card px-4 py-5 text-sm text-muted-foreground">Everyone in ERP is already in HR Studio.</p>
            ) : (
              <div className="mt-4 overflow-x-auto rounded-2xl border bg-card">
                <table className="w-full min-w-[56rem] text-left text-sm">
                  <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">Person</th>
                      <th className="px-3 py-2.5 font-semibold">Designation</th>
                      <th className="px-3 py-2.5 font-semibold">Phone</th>
                      <th className="px-3 py-2.5 font-semibold">Department</th>
                      <th className="px-3 py-2.5 font-semibold">Joining date</th>
                      <th className="px-3 py-2.5 font-semibold" />
                    </tr>
                  </thead>
                  <tbody>
                    {hub.notInHr.map((p) => (
                      <HubAddRow key={p.key} person={p} departments={hub.hr.ok ? hub.hr.departments : []} today={hub.day} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

function ModuleCard({ card }: { card: HubCard }) {
  return (
    <article className="flex flex-col rounded-2xl border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-title text-xl text-primary">{card.title}</h2>
        {/* The whole window, not this frame. */}
        <a href={card.href} target="_top" className="shrink-0 text-sm font-semibold text-primary underline-offset-4 hover:underline">
          Open
        </a>
      </div>
      {card.lines.length ? (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
          {card.lines.map((l) => (
            <div key={l.label}>
              <dd className="text-2xl font-semibold tabular-nums">{l.value}</dd>
              <dt className="text-xs text-muted-foreground">{l.label}</dt>
            </div>
          ))}
        </dl>
      ) : null}
      {card.note ? <p className="mt-3 text-sm text-muted-foreground">{card.note}</p> : null}
    </article>
  );
}

const TODAY_TONE: Record<string, string> = {
  "In office": "bg-emerald-100 text-emerald-800",
  Remote: "bg-sky-100 text-sky-800",
  "On leave": "bg-amber-100 text-amber-800",
  "Not in yet": "bg-rose-100 text-rose-800",
  Off: "bg-muted text-muted-foreground",
};

function PersonRow({ p, dash, showCrm, showPlanning }: { p: HubPerson; dash: React.ReactNode; showCrm: boolean; showPlanning: boolean }) {
  return (
    <tr className="border-t">
      <td className="px-3 py-2.5">
        <div className="font-medium">{p.name}</div>
        <div className="text-xs text-muted-foreground">{[p.designation, p.department].filter(Boolean).join(" · ") || "no designation"}{p.status && p.status !== "Active" ? ` · ${p.status}` : ""}</div>
      </td>
      <td className="px-3 py-2.5">
        {p.login === "yes" ? "Yes" : p.login === "off" ? <span className="text-amber-700">Switched off</span> : <span className="text-muted-foreground">No login</span>}
      </td>
      <td className="px-3 py-2.5">{p.today ? <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TODAY_TONE[p.today] ?? "bg-muted"}`}>{p.today}</span> : dash}</td>
      <td className="px-3 py-2.5 tabular-nums">{p.month ? `${p.month.present} / ${p.month.absent} / ${p.month.late} / ${p.month.leave}` : dash}</td>
      <td className="px-3 py-2.5 tabular-nums">{p.leaveDaysThisYear === null ? dash : `${p.leaveDaysThisYear} d`}</td>
      {showCrm ? <td className="px-3 py-2.5 tabular-nums">{p.openLeads === null ? dash : p.openLeads}</td> : null}
      {showPlanning ? <td className="px-3 py-2.5 tabular-nums">{p.openJobs === null ? dash : p.openJobs}</td> : null}
      {showPlanning ? <td className="px-3 py-2.5 tabular-nums">{p.hoursThisMonth === null ? dash : hoursLabel(p.hoursThisMonth)}</td> : null}
    </tr>
  );
}

export default function HrHubPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
      <Overview />
    </Suspense>
  );
}
