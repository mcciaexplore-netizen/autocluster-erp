"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { Section } from "@/components/maintenance/ui";
import { fieldCls, stamp } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import type { UsagePageView } from "@/lib/documents-data";
import { formatDate } from "@/lib/format";

const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
const th = "border-b px-3 py-2 text-left font-medium whitespace-nowrap";
const td = "border-b px-3 py-2 align-top";
const num = `${td} text-right tabular-nums`;

/** A wide table scrolls inside its own box; the page never moves sideways. */
const Box = ({ children }: { children: React.ReactNode }) => (
  <div className="overflow-x-auto rounded-xl border" tabIndex={0} role="group" aria-label="Table">
    <table className="w-full text-sm">{children}</table>
  </div>
);

export function Usage({ data }: { data: UsagePageView }) {
  const router = useRouter();
  const [from, setFrom] = useState(data.from);
  const [to, setTo] = useState(data.to);
  const total = (k: "enquiries" | "applications" | "bookings") => data.website.reduce((n, d) => n + d[k], 0);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader className="mb-0 md:mb-0" title="Usage" description="How much the ERP is used. Counts only, from its own records. The system Admin sign-in and work done by the system are left out." />
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          router.push(`/documents/usage?from=${from}&to=${to}`);
        }}
      >
        <label className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-none">
          From
          <input type="date" value={from} max={data.today} onChange={(e) => setFrom(e.target.value)} className={fieldCls} />
        </label>
        <label className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-none">
          To
          <input type="date" value={to} max={data.today} onChange={(e) => setTo(e.target.value)} className={fieldCls} />
        </label>
        <Button type="submit" variant="outline">
          Show
        </Button>
      </form>
      <p className="text-sm text-muted-foreground">
        {formatDate(data.from)} to {formatDate(data.to)}.{data.shortened ? " Up to 31 days are shown at a time." : ""}
      </p>
      <Section title="From the website">
        <Box>
          <thead>
            <tr>
              <th className={th}>Day</th>
              <th className={`${th} text-right`}>Enquiries</th>
              <th className={`${th} text-right`}>Job applications</th>
              <th className={`${th} text-right`}>Hall bookings</th>
            </tr>
          </thead>
          <tbody>
            {data.website.map((d) => (
              <tr key={d.day}>
                <td className={td}>{short(d.day)}</td>
                <td className={num}>{d.enquiries}</td>
                <td className={num}>{d.applications}</td>
                <td className={num}>{d.bookings}</td>
              </tr>
            ))}
            <tr className="font-semibold">
              <td className={td}>Total</td>
              <td className={num}>{total("enquiries")}</td>
              <td className={num}>{total("applications")}</td>
              <td className={num}>{total("bookings")}</td>
            </tr>
          </tbody>
        </Box>
      </Section>
      <Section title="Staff" hint="Sign-ins per day, the days each person was active, and what they did.">
        <Box>
          <thead>
            <tr>
              <th className={th}>Person</th>
              {data.days.map((d) => (
                <th key={d} className={`${th} text-right`}>
                  {short(d)}
                </th>
              ))}
              <th className={`${th} text-right`}>Sign-ins</th>
              <th className={`${th} text-right`}>Days active</th>
              <th className={`${th} text-right`}>Actions</th>
              <th className={th}>Last activity</th>
            </tr>
          </thead>
          <tbody>
            {data.people.map((p) => (
              <tr key={p.id}>
                <td className={td}>{p.name}</td>
                {p.perDay.map((n, i) => (
                  <td key={data.days[i]} className={num}>
                    {n}
                  </td>
                ))}
                <td className={num}>{p.signIns}</td>
                <td className={num}>{p.daysActive}</td>
                <td className={num}>{p.actions}</td>
                <td className={`${td} whitespace-nowrap`}>{p.lastAt ? stamp(p.lastAt) : "None in these days"}</td>
              </tr>
            ))}
          </tbody>
        </Box>
      </Section>
      <Section title="By module" hint="What staff did in each part of the ERP.">
        {data.modules.length ? (
          <Box>
            <thead>
              <tr>
                <th className={th}>Module</th>
                <th className={`${th} text-right`}>Actions</th>
                <th className={`${th} text-right`}>People</th>
                <th className={th}>Who</th>
                <th className={th}>Last</th>
              </tr>
            </thead>
            <tbody>
              {data.modules.map((m) => (
                <tr key={m.area}>
                  <td className={td}>{m.area}</td>
                  <td className={num}>{m.actions}</td>
                  <td className={num}>{m.people}</td>
                  <td className={`${td} min-w-56`}>{data.matrix.filter((x) => x.area === m.area).map((x) => `${x.name} (${x.actions})`).join(", ")}</td>
                  <td className={`${td} whitespace-nowrap`}>{stamp(m.lastAt)}</td>
                </tr>
              ))}
            </tbody>
          </Box>
        ) : (
          <p className="text-muted-foreground">Nothing was done in these days.</p>
        )}
      </Section>
    </div>
  );
}
