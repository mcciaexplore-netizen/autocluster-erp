"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { fieldCls } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import type { ProgrammeListView } from "@/lib/training-data";
import { KIND_LABEL, kindLabel, type ProgrammeKind, STATUS_LABEL, type ShownStatus } from "@/lib/training/rules";
import { ProgrammeForm } from "./programme-form";
import { money, ProgrammeTag } from "./ui";

export function ProgrammeList({ data }: { data: ProgrammeListView }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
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
      {adding ? <ProgrammeForm offered={data.offered} id={null} value={{ kind: "TRAINING", title: "", description: "", startsOn: "", endsOn: "", timing: "", venue: "", seats: "", payMethod: "PERSON", fee: "", receiptOnly: false, gstApplies: true, facultyIds: [] }} faculty={data.faculty} onClose={() => setAdding(false)} onCreated={(id) => router.push(`/training/${id}`)} /> : null}
    </div>
  );
}
