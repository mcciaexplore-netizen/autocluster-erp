"use client";

import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { Section } from "@/components/maintenance/ui";
import { FormDialog, Tag, useAct } from "@/components/projects/ui";
import { ProgrammeTag, ReasonDialog } from "@/components/training/ui";
import { Button } from "@/components/ui/button";
import { askSessionAction, withdrawSessionAction } from "@/lib/actions/incubation-more";
import { formatDate } from "@/lib/format";
import type { SessionsView } from "@/lib/incubation-more-data";
import { ASK_STATUS } from "@/lib/incubation/rules";
import { Box } from "./ui";

export function Sessions({ data }: { data: SessionsView }) {
  const [asking, setAsking] = useState(false);
  const [back, setBack] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Awareness sessions" description="Skill Development plans and holds them. Incubation asks for one here." actions={data.manage && data.trainingOn ? <Button type="button" onClick={() => setAsking(true)}>Ask for a session</Button> : null} />
      {data.trainingOn ? null : <p className="text-muted-foreground">Skill Development is switched off, so a session cannot be asked for now.</p>}
      {data.asks.length ? (
        <Section title="Asked for">
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.asks.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="min-w-0"><p className="font-medium wrap-anywhere">{a.topic} <Tag tone={a.status === "ASKED" ? "soon" : "cancelled"}>{ASK_STATUS[a.status]}</Tag></p><p className="text-sm text-muted-foreground wrap-anywhere">{[a.wantedOn ? `Wanted on ${formatDate(a.wantedOn)}` : "", a.details, a.answer].filter(Boolean).join(" · ")}</p></div>
                {data.manage && a.status === "ASKED" ? <Button type="button" size="sm" variant="ghost" onClick={() => setBack(a.id)}>Not needed</Button> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section title="Sessions">
        {data.sessions.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.sessions.map((s) => (
              <li key={s.id} className="p-3">
                <p className="flex flex-wrap items-center gap-2 font-medium">{data.seeTraining ? <Link href={`/training/${s.id}`} className="text-primary underline wrap-anywhere">{s.title}</Link> : <span className="wrap-anywhere">{s.title}</span>} <ProgrammeTag status={s.status} /></p>
                <p className="text-sm text-muted-foreground wrap-anywhere">{formatDate(s.startsOn)}{s.endsOn !== s.startsOn ? ` to ${formatDate(s.endsOn)}` : ""} · {s.venue} · {s.registered} registered, {s.attended} attended{s.feedback == null ? "" : ` · feedback ${s.feedback} of 5`}</p>
              </li>
            ))}
          </ul>
        ) : <p className="text-muted-foreground">No sessions yet.</p>}
      </Section>
      {asking ? <AskDialog onClose={() => setAsking(false)} /> : null}
      {back ? <ReasonDialog title="The session is not needed" submitLabel="Save" okMessage="Saved" act={(r) => withdrawSessionAction(back, r)} onClose={() => setBack(null)} /> : null}
    </div>
  );
}

function AskDialog({ onClose }: { onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ topic: "", details: "", wantedOn: "" });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Ask for an awareness session" description="The head of Skill Development gets a bell notice." submitLabel="Ask" pending={pending} onSubmit={() => run(() => askSessionAction(v), "Skill Development has been asked", onClose)}>
      <Box v={v} set={set} k="topic" label="Topic" max={200} />
      <Box v={v} set={set} k="wantedOn" label="Wanted on" type="date" optional />
      <Box v={v} set={set} k="details" label="Details" max={2000} rows={3} optional helper="For whom, and how many people." />
    </FormDialog>
  );
}
