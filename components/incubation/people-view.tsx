"use client";

import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { HistoryList } from "@/components/documents/ui";
import { Section } from "@/components/maintenance/ui";
import { FormDialog, Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { saveIncPersonAction } from "@/lib/actions/incubation-more";
import type { IncPeopleView, IncPerson } from "@/lib/incubation-more-data";
import { Box } from "./ui";

type Kind = "MENTOR" | "JURY";

function PersonForm({ kind, p, onClose }: { kind: Kind; p: IncPerson | null; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ name: p?.name ?? "", organisation: p?.organisation ?? "", expertise: p?.expertise ?? "", phone: p?.phone ?? "", email: p?.email ?? "", isActive: p?.isActive ?? true });
  const set = (x: Partial<typeof v>) => setV((y) => ({ ...y, ...x }));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`${p ? "Change the" : "Add a"} ${kind === "JURY" ? "jury member" : "mentor"}`} pending={pending} onSubmit={() => run(() => saveIncPersonAction(p?.id ?? null, { ...v, kind }), "Saved", onClose)}>
      <Box v={v} set={set} k="name" label="Name" max={120} />
      <Box v={v} set={set} k="organisation" label="Organisation" max={160} optional />
      <Box v={v} set={set} k="expertise" label="Expertise" max={300} optional />
      <Box v={v} set={set} k="phone" label="Phone" max={40} optional />
      <Box v={v} set={set} k="email" label="Email" max={160} optional />
      <label className="flex min-h-11 items-center gap-3 text-base"><input type="checkbox" className="size-5" checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> Takes part now</label>
    </FormDialog>
  );
}

export function IncubationPeople({ data }: { data: IncPeopleView }) {
  const [open, setOpen] = useState<{ kind: Kind; p: IncPerson | null } | null>(null);
  const list = (kind: Kind, title: string, rows: (IncPerson & { startups?: { id: string; name: string }[] })[]) => (
    <Section title={title} actions={data.manage ? <Button type="button" onClick={() => setOpen({ kind, p: null })}>Add</Button> : null}>
      {rows.length ? (
        <ul className="flex flex-col divide-y rounded-xl border">
          {rows.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="min-w-0">
                <p className="font-semibold wrap-anywhere">{p.name} {p.isActive ? null : <Tag tone="closed">Not now</Tag>}</p>
                <p className="text-sm text-muted-foreground wrap-anywhere">{[p.organisation, p.expertise, p.phone, p.email].filter(Boolean).join(" · ")}</p>
                {p.startups?.length ? <p className="text-sm wrap-anywhere">Mentor of {p.startups.map((s, i) => <span key={s.id}>{i ? ", " : ""}<Link href={`/incubation/${s.id}`} className="text-primary underline">{s.name}</Link></span>)}</p> : null}
              </div>
              {data.manage ? <Button type="button" size="sm" variant="ghost" onClick={() => setOpen({ kind, p })}>Change</Button> : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-muted-foreground">Nobody yet.</p>}
    </Section>
  );
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Mentors and jury" />
      {list("MENTOR", "Mentors", data.mentors)}
      {list("JURY", "Jury members", data.jury)}
      <Section title="History"><HistoryList rows={data.history} /></Section>
      {open ? <PersonForm kind={open.kind} p={open.p} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
