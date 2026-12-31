"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { fieldCls } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { declineSessionAction } from "@/lib/actions/incubation-more";
import { formatDate } from "@/lib/format";
import type { ProgrammeListView } from "@/lib/training-data";
import { KIND_LABEL, kindLabel, type ProgrammeKind, STATUS_LABEL, type ShownStatus } from "@/lib/training/rules";
import { ProgrammeForm, type ProgrammeFormValue } from "./programme-form";
import { money, ProgrammeTag, ReasonDialog } from "./ui";

const NEW: ProgrammeFormValue = { kind: "TRAINING", title: "", description: "", startsOn: "", endsOn: "", timing: "", venue: "", seats: "", payMethod: "PERSON", fee: "", receiptOnly: false, gstApplies: true, facultyIds: [] };

export function ProgrammeList({ data }: { data: ProgrammeListView }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [ask, setAsk] = useState<{ a: ProgrammeListView["asked"][number]; no: boolean } | null>(null);
  const [find, setFind] = useState("");
  const [status, setStatus] = useState("");
  const [kind, setKind] = useState("");
  const f = find.trim().toLowerCase();
  const rows = data.rows.filter((r) => (!f || `${r.number} ${r.title} ${r.venue}`.toLowerCase().includes(f)) && (status ? r.status === status : true) && (kind ? r.kind === kind : true));
  return (
    <div>
      <PageHeader
        title="Training programmes"
        actions={
          data.manage ? (
            <Button type="button" onClick={() => setAdding(true)}>
              <Plus aria-hidden /> New programme
            </Button>
          ) : null
        }
      />
      {data.asked.length ? (
        <section className="mb-5 rounded-2xl border bg-card p-4">
          <h2 className="mb-2 text-lg font-semibold">Incubation asks for an awareness session</h2>
          <ul className="flex flex-col divide-y">
            {data.asked.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0"><p className="font-medium wrap-anywhere">{a.topic}</p><p className="text-sm text-muted-foreground wrap-anywhere">{[a.wantedOn ? `Wanted on ${formatDate(a.wantedOn)}` : "", a.details].filter(Boolean).join(" · ")}</p></div>
                <span className="flex flex-wrap gap-2"><Button type="button" size="sm" onClick={() => setAsk({ a, no: false })}>Make the programme</Button><Button type="button" size="sm" variant="ghost" onClick={() => setAsk({ a, no: true })}>Decline</Button></span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <input type="search" aria-label="Find a programme" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find by title, number or venue" className={fieldCls} autoComplete="off" />
        <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)} className={fieldCls}>
          <option value="">Every kind</option>
          {(Object.keys(KIND_LABEL) as ProgrammeKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={fieldCls}>
          <option value="">All programmes</option>
          {(Object.keys(STATUS_LABEL) as ShownStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </div>
      {rows.length ? (
        <ul className="flex flex-col divide-y rounded-2xl border bg-card">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/training/${r.id}`} className="flex flex-col gap-1.5 p-4 hover:bg-secondary/50">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold text-primary wrap-anywhere">{r.title}</span>
                  <ProgrammeTag status={r.status} />
                </span>
                <span className="text-sm text-muted-foreground wrap-anywhere">
                  {r.kind === "TRAINING" ? "" : `${kindLabel(r.kind)} · `}{formatDate(r.startsOn)}
                  {r.endsOn !== r.startsOn ? ` to ${formatDate(r.endsOn)}` : ""} · {r.venue} · {r.taken} of {r.seats} seats taken · {r.fee > 0 ? `${money(r.fee)}${r.payMethod === "LUMP" ? " in all" : ""}` : "Free"} · {r.number}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border bg-card p-6 text-muted-foreground">{data.rows.length ? "No programme matches." : "No training programmes yet."}</p>
      )}
      {ask?.no ? <ReasonDialog title="Decline the session" description="Incubation is told, with your reason." submitLabel="Decline" okMessage="Incubation has been told" act={(r) => declineSessionAction(ask.a.id, r)} onClose={() => setAsk(null)} /> : null}
      {ask && !ask.no ? <ProgrammeForm id={null} askId={ask.a.id} value={{ ...NEW, kind: "AWARENESS", title: ask.a.topic, description: ask.a.details, startsOn: ask.a.wantedOn ?? "", endsOn: ask.a.wantedOn ?? "" }} faculty={data.faculty} onClose={() => setAsk(null)} onCreated={(id) => router.push(`/training/${id}`)} /> : null}
      {adding ? <ProgrammeForm offered={data.offered} id={null} value={NEW} faculty={data.faculty} onClose={() => setAdding(false)} onCreated={(id) => router.push(`/training/${id}`)} /> : null}
    </div>
  );
}
