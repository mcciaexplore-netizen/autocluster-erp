"use client";

import { Download } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { Fact, Section } from "@/components/maintenance/ui";
import { fieldCls } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import type { getTrainingReport } from "@/lib/training-data";
import { PERIOD_LABEL, type PeriodBy } from "@/lib/training/period";
import { KIND_LABEL, kindLabel, STATUS_LABEL } from "@/lib/training/rules";
import { money, ProgrammeTag } from "./ui";

const rs = (p: number) => money(p / 100);

export function ReportView({ data }: { data: Awaited<ReturnType<typeof getTrainingReport>> }) {
  const router = useRouter();
  const [v, setV] = useState({ by: data.period.by, on: data.period.on, from: data.period.from, to: data.period.to, kind: data.kind, status: data.status });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const queryOf = (x: typeof v) => new URLSearchParams(Object.entries(x).filter(([k, val]) => val && (x.by === "dates" ? k !== "on" : k !== "from" && k !== "to"))).toString();
  const shown = queryOf({ by: data.period.by, on: data.period.on, from: data.period.from, to: data.period.to, kind: data.kind, status: data.status });
  const { rows, totals: t } = data.report;
  const label = "flex flex-col gap-1 text-sm font-medium";
  return (
    <div>
      <PageHeader title="Training report" description={`Programmes that start from ${formatDate(data.period.from)} to ${formatDate(data.period.to)}.`} actions={rows.length ? <Button asChild variant="outline"><a href={`/training/reports/excel?${shown}`} download><Download aria-hidden /> Download Excel</a></Button> : null} />
      <form className="mb-5 grid gap-3 rounded-2xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end" onSubmit={(e) => { e.preventDefault(); router.push(`/training/reports?${queryOf(v)}`); }}>
        <label className={label}>Period<select value={v.by} onChange={(e) => set({ by: e.target.value as PeriodBy })} className={fieldCls}>{(Object.keys(PERIOD_LABEL) as PeriodBy[]).map((k) => <option key={k} value={k}>{PERIOD_LABEL[k]}</option>)}</select></label>
        {v.by === "dates" ? (
          <>
            <label className={label}>From<input type="date" value={v.from} onChange={(e) => set({ from: e.target.value })} className={fieldCls} /></label>
            <label className={label}>To<input type="date" value={v.to} onChange={(e) => set({ to: e.target.value })} className={fieldCls} /></label>
          </>
        ) : <label className={label}>Any day in it<input type="date" value={v.on} onChange={(e) => set({ on: e.target.value })} className={fieldCls} /></label>}
        <label className={label}>Kind<select value={v.kind} onChange={(e) => set({ kind: e.target.value })} className={fieldCls}><option value="">Every kind</option>{Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className={label}>Status<select value={v.status} onChange={(e) => set({ status: e.target.value })} className={fieldCls}><option value="">All except cancelled</option>{Object.entries(STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <Button type="submit">Show</Button>
      </form>
      {rows.length ? (
        <>
          <Section title="Total">
            <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Fact label="Programmes">{rows.length}</Fact>
              <Fact label="Registered">{t.registered}</Fact>
              <Fact label="Attended">{t.attended}</Fact>
              <Fact label="Feedback">{t.feedback == null ? "None yet" : `${t.feedback} of 5`}</Fact>
              <Fact label="Fees received">{rs(t.receivedPaise)}</Fact>
              <Fact label="Fees owed">{rs(t.owedPaise)}</Fact>
              <Fact label="Other income">{rs(t.otherPaise)}</Fact>
              <Fact label="Expenses">{rs(t.expensesPaise)}</Fact>
              <Fact label="Income less expenses">{rs(t.netPaise)}</Fact>
            </dl>
          </Section>
          <ul className="mt-5 flex flex-col divide-y rounded-2xl border bg-card">
            {rows.map((r) => (
              <li key={r.id} className="p-4">
                <p className="flex flex-wrap items-center gap-2"><Link href={`/training/${r.id}`} className="font-semibold text-primary wrap-anywhere">{r.title}</Link><ProgrammeTag status={r.status} /></p>
                <p className="text-sm text-muted-foreground wrap-anywhere">{r.kind === "TRAINING" ? "" : `${kindLabel(r.kind)} · `}{formatDate(r.startsOn)}{r.endsOn !== r.startsOn ? ` to ${formatDate(r.endsOn)}` : ""} · {r.venue} · {r.registered} registered, {r.attended} attended{r.feedback == null ? "" : ` · feedback ${r.feedback} of 5`}</p>
                <p className="text-sm wrap-anywhere">Received {rs(r.receivedPaise + r.otherPaise)} · Expenses {rs(r.expensesPaise)} · Left {rs(r.netPaise)}{r.owedPaise ? ` · Owed ${rs(r.owedPaise)}` : ""}</p>
              </li>
            ))}
          </ul>
        </>
      ) : <p className="rounded-2xl border bg-card p-6 text-muted-foreground">No programme starts in this period.</p>}
    </div>
  );
}
