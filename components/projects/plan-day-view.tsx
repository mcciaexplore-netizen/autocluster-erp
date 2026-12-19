"use client";

import { CalendarRange, Lock, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { DateRangeFilter } from "@/components/common/date-range-filter";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { inRange, rangeFor, type DateRange } from "@/lib/date-ranges";
import { formatDate } from "@/lib/format";
import type { PlanDayData } from "@/lib/projects-data";
import { Tag } from "./ui";

const selectCls = "h-11 w-full max-w-full rounded-xl border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** What is planned, day by day, across projects: Yesterday, Today, Tomorrow and the shared date filters. Each person sees their own departments' plans. */
export function PlanDayView({ data }: { data: PlanDayData }) {
  const [range, setRange] = useState<DateRange | null>(() => rangeFor("day", data.today));
  const [dept, setDept] = useState("");
  const rows = useMemo(() => data.rows.filter((r) => inRange(r.planDate, range) && (!dept || r.deptCode === dept)), [data.rows, range, dept]);
  const days = useMemo(() => [...new Set(rows.map((r) => r.planDate))].sort(), [rows]);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-4">
        <DateRangeFilter label="Day or period" value={range} onChange={setRange} quickDays />
        <label className="flex max-w-full flex-col gap-1 text-sm font-medium">
          Department
          <select className={selectCls} value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">All my departments</option>
            {data.departments.map((d) => (
              <option key={d.code} value={d.code}>
                {d.code} - {d.name}
              </option>
            ))}
          </select>
        </label>
        {dept || range?.from !== data.today || range?.to !== data.today ? (
          <Button
            type="button"
            variant="ghost"
            className="h-11"
            onClick={() => {
              setDept("");
              setRange(rangeFor("day", data.today));
            }}
          >
            Back to today
          </Button>
        ) : null}
      </div>
      {!rows.length ? (
        <EmptyState icon={CalendarRange} title="Nothing is planned for these dates" description="The head of each department plans the activities on the project's page." />
      ) : (
        days.map((d) => (
          <section key={d} className="rounded-2xl border bg-card p-4" aria-label={formatDate(d)}>
            <h2 className="mb-2 font-semibold text-primary">
              {formatDate(d)} {d === data.today ? <Tag tone="info">Today</Tag> : null}
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Time</th>
                    <th className="py-2 pr-3 font-medium">Department</th>
                    <th className="py-2 pr-3 font-medium">Facility</th>
                    <th className="py-2 pr-3 font-medium">Activity</th>
                    <th className="py-2 font-medium">Project</th>
                  </tr>
                </thead>
                <tbody>
                  {rows
                    .filter((r) => r.planDate === d)
                    .map((r) => (
                      <tr key={r.id} className="border-b last:border-0">
                        <td className="py-2 pr-3 whitespace-nowrap">{r.startsAt ? `${r.startsAt}${r.endsAt ? ` - ${r.endsAt}` : ""}` : "-"}</td>
                        <td className="py-2 pr-3">{r.deptCode}</td>
                        <td className="py-2 pr-3">
                          {r.facilityName}
                          {r.machineCode ? <span className="text-muted-foreground"> ({r.machineCode})</span> : null}
                        </td>
                        <td className="py-2 pr-3">
                          {r.activity}{" "}
                          {r.locked ? (
                            <Tag tone="hold">
                              <Lock className="mr-1 size-3" aria-hidden /> Test started
                            </Tag>
                          ) : null}{" "}
                          {r.special ? (
                            <Tag tone="special">
                              <ShieldAlert className="mr-1 size-3" aria-hidden /> Special issue
                            </Tag>
                          ) : null}
                        </td>
                        <td className="py-2">
                          <Link href={`/projects/${r.projectId}`} className="font-medium text-primary underline-offset-4 hover:underline">
                            {r.ref}
                          </Link>{" "}
                          <span className="text-muted-foreground">{r.company}</span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>
        ))
      )}
    </div>
  );
}
