"use client";

import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { Field } from "@/components/forms/field";
import { Section } from "@/components/maintenance/ui";
import { fieldCls, FormDialog, Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { addProgrammeFilesAction, holdHallAction, releaseHallAction, removeProgrammeFileAction } from "@/lib/actions/training";
import type { ProgrammeView } from "@/lib/training-data";
import { ReasonDialog } from "./ui";

/** The hall held in Venues for the programme, without charge. */
export function HallSection({ data }: { data: ProgrammeView }) {
  const [open, setOpen] = useState<"hold" | "release" | null>(null);
  const h = data.hall;
  if (!h && !data.halls.length) return null;
  return (
    <Section
      title="Hall"
      hint="Admin confirms it in Venues. There is no charge."
      actions={!data.halls.length ? null : h?.live ? <Button type="button" variant="outline" onClick={() => setOpen("release")}>Release the hall</Button> : <Button type="button" variant="outline" onClick={() => setOpen("hold")}>Hold a hall</Button>}
    >
      {h ? (
        <p className="flex flex-wrap items-center gap-2 text-base wrap-anywhere">
          <span className="font-semibold">{h.name}</span>
          <Tag tone={h.state === "CONFIRMED" ? "ok" : h.state === "WAITING" ? "soon" : "cancelled"}>{h.state === "CONFIRMED" ? "Confirmed" : h.state === "WAITING" ? "Waiting for Admin" : "Not held"}</Tag>
          <span className="text-sm text-muted-foreground">{[h.bookingNo, h.time, h.state === "GONE" ? h.why : ""].filter(Boolean).join(" · ")}</span>
        </p>
      ) : (
        <p className="text-muted-foreground">No hall is held.</p>
      )}
      {open === "hold" ? <HoldDialog data={data} onClose={() => setOpen(null)} /> : null}
      {open === "release" ? <ReasonDialog title="Release the hall" submitLabel="Release" okMessage="Hall released" act={(r) => releaseHallAction(data.p.id, r)} onClose={() => setOpen(null)} /> : null}
    </Section>
  );
}

function HoldDialog({ data, onClose }: { data: ProgrammeView; onClose: () => void }) {
  const { pending, run } = useAct();
  const [hallId, setHallId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const hall = data.halls.find((x) => x.id === hallId);
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Hold a hall" description="For the days of the programme, without charge. Admin approves it in Venues." submitLabel="Ask Admin" pending={pending} onSubmit={() => run(() => holdHallAction(data.p.id, { hallId, startTime: hall?.byTime ? from : null, endTime: hall?.byTime ? to : null }), "Admin has been asked", onClose)}>
      <Field label="Hall" required>
        {(p) => (
          <select {...p} value={hallId} onChange={(e) => { const x = data.halls.find((y) => y.id === e.target.value); setHallId(e.target.value); setFrom(x?.from ?? ""); setTo(x?.to ?? ""); }} className={fieldCls}>
            <option value="">Choose the hall</option>
            {data.halls.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
      </Field>
      {hall?.byTime ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="From" required helper={`Open ${hall.from} to ${hall.to}.`}>{(p) => <input {...p} type="time" value={from} onChange={(e) => setFrom(e.target.value)} className={fieldCls} />}</Field>
          <Field label="To" required>{(p) => <input {...p} type="time" value={to} onChange={(e) => setTo(e.target.value)} className={fieldCls} />}</Field>
        </div>
      ) : null}
    </FormDialog>
  );
}

/** The flyer, the mail and other papers. */
export function PapersSection({ data }: { data: ProgrammeView }) {
  const { pending, run } = useAct();
  if (!data.manage && !data.papers.length) return null;
  return (
    <Section title="Flyer and papers">
      {data.papers.length ? (
        <ul className="mb-3 flex flex-col divide-y rounded-xl border">
          {data.papers.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <a href={`/api/files/${f.fileId}`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 min-w-0 items-center text-primary underline wrap-anywhere">{f.name}</a>
              {data.manage ? <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => run(() => removeProgrammeFileAction(f.id), "File removed")}>Remove</Button> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {data.manage ? <FileDropzone env={data.uploadEnv} disabled={pending} onUploaded={(f) => f.length && run(() => addProgrammeFilesAction(data.p.id, f.map((x) => x.id)), "File added")} /> : null}
    </Section>
  );
}
