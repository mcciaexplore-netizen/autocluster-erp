"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { FormDialog, Tag, useAct } from "@/components/projects/ui";
import { ReasonDialog } from "@/components/training/ui";
import { Button } from "@/components/ui/button";
import { cancelRoundAction, decideApplicantAction, saveJuryPresentAction, saveRoundAction } from "@/lib/actions/incubation-more";
import { formatDate } from "@/lib/format";
import type { RoundsView } from "@/lib/incubation-more-data";
import { ROUND_RESULT, ROUND_STATUS, type RoundResult } from "@/lib/incubation/rules";
import { Box, Pick } from "./ui";

type Round = RoundsView["rounds"][number];
type Startup = Round["startups"][number];
const TONE = { PLANNED: "soon", HELD: "ok", CANCELLED: "cancelled" } as const;
const RTONE = { SELECTED: "ok", REJECTED: "cancelled", AGAIN: "info" } as const;

export function Checks<T extends string | number>({ legend, items, chosen, set, empty }: { legend: string; items: { id: T; label: string }[]; chosen: T[]; set: (ids: T[]) => void; empty: string }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-base font-medium">{legend}</legend>
      {items.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {items.map((i) => (
            <label key={i.id} className="flex min-h-11 items-center gap-3 rounded-xl border px-3 py-2 text-base">
              <input type="checkbox" className="size-5 shrink-0" checked={chosen.includes(i.id)} onChange={(e) => set(e.target.checked ? [...chosen, i.id] : chosen.filter((x) => x !== i.id))} />
              <span className="min-w-0 wrap-anywhere">{i.label}</span>
            </label>
          ))}
        </div>
      ) : <p className="text-sm text-muted-foreground">{empty}</p>}
    </fieldset>
  );
}

function RoundDialog({ r, data, onClose }: { r: Round | null; data: RoundsView; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ onDay: r?.onDay ?? "", atTime: r?.atTime ?? "", venue: r?.venue ?? "", notes: r?.notes ?? "", juryIds: r?.jury.map((j) => j.id) ?? [], applicantIds: r?.startups.map((s) => s.id) ?? [] });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const jury = data.people.filter((p) => p.isActive || v.juryIds.includes(p.id)).map((p) => ({ id: p.id, label: p.organisation ? `${p.name}, ${p.organisation}` : p.name }));
  const startups = [...(r?.startups.filter((s) => !s.result) ?? []), ...data.waiting].map((s) => ({ id: s.id, label: s.name }));
  return (
    <FormDialog open wide onOpenChange={(o) => !o && onClose()} title={r ? "Change the round" : "Plan a jury round"} pending={pending} onSubmit={() => run(() => saveRoundAction(r?.id ?? null, v), "Saved", onClose)}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Box v={v} set={set} k="onDay" label="Day" type="date" />
        <Box v={v} set={set} k="atTime" label="Time" type="time" optional />
      </div>
      <Box v={v} set={set} k="venue" label="Venue" max={200} />
      <Checks legend="Jury" items={jury} chosen={v.juryIds} set={(juryIds) => set({ juryIds })} empty="No jury members yet. Add them under Mentors and jury." />
      <Checks legend="Start-ups to meet" items={startups} chosen={v.applicantIds} set={(applicantIds) => set({ applicantIds })} empty="No start-up is waiting for a jury." />
      <Box v={v} set={set} k="notes" label="Notes" max={2000} rows={2} optional />
    </FormDialog>
  );
}

function DecideDialog({ r, s, criteria, onClose }: { r: Round; s: Startup; criteria: string[]; onClose: () => void }) {
  const { pending, run } = useAct();
  const points = s.marks.length ? s.marks.map((m) => m.criterion) : criteria;
  const [v, setV] = useState<Record<string, string>>({ result: s.result ?? "", remarks: s.remarks, ...Object.fromEntries(s.marks.map((m, i) => [`m${i}`, String(m.score)])) });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...(p as Record<string, string>) }));
  const marks = points.map((_, i) => Number(v[`m${i}`] || 0));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`The jury on ${s.name}`} pending={pending} onSubmit={() => run(() => decideApplicantAction(r.id, s.id, { result: v.result, marks: marks.some(Boolean) ? marks : [], remarks: v.remarks }), "Decision saved", onClose)}>
      <Pick v={v} set={set} k="result" label="Decision" empty="Choose" options={(Object.keys(ROUND_RESULT) as RoundResult[]).map((k) => ({ value: k, label: ROUND_RESULT[k] }))} />
      <div className="grid gap-4 sm:grid-cols-2">
        {points.map((c, i) => <Pick key={c} v={v} set={set} k={`m${i}`} label={c} empty="No mark" options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))} optional />)}
      </div>
      <Box v={v} set={set} k="remarks" label="Remarks of the jury" max={2000} rows={4} />
    </FormDialog>
  );
}

function PresentDialog({ r, onClose }: { r: Round; onClose: () => void }) {
  const { pending, run } = useAct();
  const [ids, setIds] = useState(r.jury.filter((j) => j.present).map((j) => j.id));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Who of the jury came" pending={pending} onSubmit={() => run(() => saveJuryPresentAction(r.id, ids), "Saved", onClose)}>
      <Checks legend="Present" items={r.jury.map((j) => ({ id: j.id, label: j.name }))} chosen={ids} set={setIds} empty="" />
    </FormDialog>
  );
}

function RoundCard({ r, data }: { r: Round; data: RoundsView }) {
  const [ask, setAsk] = useState<"edit" | "cancel" | "present" | Startup | null>(null);
  const met = r.status !== "CANCELLED" && r.onDay <= data.today;
  const close = () => setAsk(null);
  return (
    <li className="rounded-2xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold wrap-anywhere">{formatDate(r.onDay)}{r.atTime ? `, ${r.atTime}` : ""} <Tag tone={TONE[r.status]}>{ROUND_STATUS[r.status]}</Tag></h2>
        {data.manage ? (
          <span className="flex flex-wrap gap-2">
            {r.status === "PLANNED" ? <Button type="button" size="sm" variant="outline" onClick={() => setAsk("edit")}>Change</Button> : null}
            {met ? <Button type="button" size="sm" variant="outline" onClick={() => setAsk("present")}>Who came</Button> : null}
            {r.status === "PLANNED" && !r.startups.some((s) => s.result) ? <Button type="button" size="sm" variant="ghost" onClick={() => setAsk("cancel")}>Cancel</Button> : null}
          </span>
        ) : null}
      </div>
      <p className="text-base wrap-anywhere">{r.venue}</p>
      <p className="text-sm text-muted-foreground wrap-anywhere">Jury: {r.jury.map((j) => (met && !j.present ? `${j.name} (did not come)` : j.name)).join(", ")}</p>
      {r.notes ? <p className="text-sm whitespace-pre-line wrap-anywhere">{r.notes}</p> : null}
      {r.cancelReason ? <p className="text-sm wrap-anywhere">Cancelled: {r.cancelReason}</p> : null}
      <ul className="mt-3 flex flex-col divide-y rounded-xl border">
        {r.startups.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div className="min-w-0">
              <p className="wrap-anywhere"><Link href={`/incubation/applicants/${s.id}`} className="inline-flex min-h-11 items-center font-medium text-primary underline">{s.name}</Link> {s.result ? <Tag tone={RTONE[s.result]}>{ROUND_RESULT[s.result]}</Tag> : null}</p>
              {s.marks.length ? <p className="text-sm text-muted-foreground">{s.marks.map((m) => `${m.criterion} ${m.score}`).join(", ")}</p> : null}
              {s.remarks ? <p className="text-sm wrap-anywhere">{s.remarks}</p> : null}
            </div>
            {data.manage && met && s.status !== "JOINED" && s.status !== "WITHDRAWN" ? <Button type="button" size="sm" variant={s.result ? "ghost" : "default"} onClick={() => setAsk(s)}>{s.result ? "Correct it" : "Record the decision"}</Button> : null}
          </li>
        ))}
      </ul>
      {ask === "edit" ? <RoundDialog r={r} data={data} onClose={close} /> : null}
      {ask === "present" ? <PresentDialog r={r} onClose={close} /> : null}
      {ask === "cancel" ? <ReasonDialog title="Cancel the round" submitLabel="Cancel the round" okMessage="Round cancelled" act={(x) => cancelRoundAction(r.id, x)} onClose={close} /> : null}
      {ask && typeof ask === "object" ? <DecideDialog r={r} s={ask} criteria={data.criteria} onClose={close} /> : null}
    </li>
  );
}

export function JuryRounds({ data }: { data: RoundsView }) {
  const [adding, setAdding] = useState(false);
  return (
    <div>
      <PageHeader title="Jury rounds" actions={data.manage ? <Button type="button" onClick={() => setAdding(true)}><Plus aria-hidden /> Plan a round</Button> : null} />
      {data.waiting.length ? <p className="mb-4 text-base wrap-anywhere">Waiting for a round: {data.waiting.map((w) => w.name).join(", ")}</p> : null}
      {data.rounds.length ? <ul className="flex flex-col gap-4">{data.rounds.map((r) => <RoundCard key={r.id} r={r} data={data} />)}</ul> : <p className="rounded-2xl border bg-card p-6 text-muted-foreground">No jury rounds yet.</p>}
      {adding ? <RoundDialog r={null} data={data} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
