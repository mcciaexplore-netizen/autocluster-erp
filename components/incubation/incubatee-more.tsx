"use client";

import Link from "next/link";
import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { Fact, Section } from "@/components/maintenance/ui";
import { FormDialog, stamp, Tag, useAct } from "@/components/projects/ui";
import { FeedbackDialog } from "@/components/training/person-dialogs";
import { ReasonDialog } from "@/components/training/ui";
import { Button } from "@/components/ui/button";
import { addIncFeedbackAction, addNeedAction, addUsageAction, billFeeAction, closeNeedAction, commentNeedAction, endMentorAction, linkMentorAction, receiveFeeAction, refundFeeAction, removeUsageAction, saveAlumniAction, setFeeAction } from "@/lib/actions/incubation-more";
import { rupees } from "@/lib/admin/format";
import { formatDate } from "@/lib/format";
import type { IncubateeView } from "@/lib/incubation-data";
import { MONEY_MODES } from "@/lib/incubation/rules";
import { Box, Pick } from "./ui";

type P = { data: IncubateeView };
type Close = { onClose: () => void };
function useForm<T extends Record<string, unknown>>(start: T) {
  const [v, setV] = useState(start);
  return { v, set: (p: Partial<T>) => setV((x) => ({ ...x, ...p })), ...useAct() };
}
const link = "font-medium text-primary underline wrap-anywhere";
const FEE = { DUE: ["To be received", "soon"], BILLED: ["Invoice made", "info"], RECEIVED: ["Received", "ok"], REFUNDED: ["Refunded", "closed"] } as const;

// ---- Registration fee ----

export function FeeSection({ data }: P) {
  const { fee, usualFee, mayBillFee } = data.more;
  const id = data.profile.id;
  const [ask, setAsk] = useState<"set" | "receive" | "refund" | null>(null);
  const { pending, run } = useAct();
  if (!fee && !data.manage) return null;
  const due = fee?.status === "DUE";
  return (
    <Section title="Registration fee">
      {fee ? (
        <div className="text-base wrap-anywhere">
          <p><strong>{rupees(fee.amountPaise)}</strong> <Tag tone={FEE[fee.status][1]}>{FEE[fee.status][0]}</Tag></p>
          {fee.invoice ? <p>Invoice: {fee.invoice.href ? <Link href={fee.invoice.href} className={link}>{fee.invoice.label}</Link> : fee.invoice.label}</p> : null}
          {fee.receivedOn ? <p>Received on {formatDate(fee.receivedOn)}, {fee.receivedMode} {fee.receivedRef}</p> : null}
          {fee.refundedOn ? <p>Refunded on {formatDate(fee.refundedOn)}: {fee.refundReason}</p> : null}
        </div>
      ) : <p className="text-muted-foreground">No registration fee is asked.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {data.manage && (!fee || due) ? <Button type="button" size="sm" variant="outline" onClick={() => setAsk("set")}>{fee ? "Change the amount" : "Ask for a fee"}</Button> : null}
        {data.manage && due && mayBillFee ? <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run(() => billFeeAction(id), "Draft invoice made. Accounts check it and raise it.")}>Start an invoice</Button> : null}
        {data.money && due ? <Button type="button" size="sm" onClick={() => setAsk("receive")}>Received without an invoice</Button> : null}
        {data.money && fee?.receivedOn && !fee.refundedOn ? <Button type="button" size="sm" variant="ghost" onClick={() => setAsk("refund")}>Refund it</Button> : null}
      </div>
      {ask === "set" ? <AmountDialog id={id} start={fee ? String(fee.amountPaise / 100) : usualFee} onClose={() => setAsk(null)} /> : null}
      {ask === "receive" ? <FeeReceived id={id} today={data.today} onClose={() => setAsk(null)} /> : null}
      {ask === "refund" ? <FeeRefund id={id} today={data.today} onClose={() => setAsk(null)} /> : null}
    </Section>
  );
}
function AmountDialog({ id, start, onClose }: { id: string; start: string } & Close) {
  const { v, set, pending, run } = useForm({ amount: start });
  return <FormDialog open onOpenChange={(o) => !o && onClose()} title="Registration fee" pending={pending} onSubmit={() => run(() => setFeeAction(id, v.amount), "Saved", onClose)}><Box v={v} set={set} k="amount" label="Amount, in rupees" max={20} helper="Before GST." /></FormDialog>;
}
function FeeReceived({ id, today, onClose }: { id: string; today: string } & Close) {
  const { v, set, pending, run } = useForm({ on: today, mode: "", reference: "" });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="The fee was received" pending={pending} onSubmit={() => run(() => receiveFeeAction(id, v), "Saved", onClose)}>
      <Box v={v} set={set} k="on" label="Received on" type="date" />
      <Pick v={v} set={set} k="mode" label="Paid by" empty="Choose" options={MONEY_MODES.map((m) => ({ value: m, label: m }))} />
      <Box v={v} set={set} k="reference" label="Receipt number or reference" max={80} />
    </FormDialog>
  );
}
function FeeRefund({ id, today, onClose }: { id: string; today: string } & Close) {
  const { v, set, pending, run } = useForm({ on: today, reason: "" });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Refund the fee" pending={pending} onSubmit={() => run(() => refundFeeAction(id, v.on, v.reason), "Saved", onClose)}>
      <Box v={v} set={set} k="on" label="Refunded on" type="date" />
      <Box v={v} set={set} k="reason" label="Reason" max={500} rows={3} />
    </FormDialog>
  );
}

// ---- Mentors ----

export function MentorsSection({ data }: P) {
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<number | null>(null);
  const { mentorLinks, mentors } = data.more;
  return (
    <Section title="Mentors" actions={data.manage && data.status === "ACTIVE" ? <Button type="button" variant="outline" onClick={() => setAdding(true)}>Add a mentor</Button> : null}>
      {mentorLinks.length ? (
        <ul className="flex flex-col divide-y rounded-xl border">
          {mentorLinks.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="min-w-0"><p className="font-medium wrap-anywhere">{m.name}</p><p className="text-sm text-muted-foreground wrap-anywhere">{[m.expertise, `from ${formatDate(m.fromDay)}${m.toDay ? ` to ${formatDate(m.toDay)}` : ""}`, m.note].filter(Boolean).join(" · ")}</p></div>
              {data.manage && !m.toDay ? <Button type="button" size="sm" variant="ghost" onClick={() => setEnding(m.id)}>Ends</Button> : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-muted-foreground">No mentor yet.</p>}
      {adding ? <MentorDialog data={data} mentors={mentors} onClose={() => setAdding(false)} /> : null}
      {ending != null ? <EndMentor id={ending} today={data.today} onClose={() => setEnding(null)} /> : null}
    </Section>
  );
}
function MentorDialog({ data, mentors, onClose }: P & { mentors: { id: number; name: string }[] } & Close) {
  const { v, set, pending, run } = useForm({ person: "", from: data.today, note: "" });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Add a mentor" pending={pending} onSubmit={() => run(() => linkMentorAction(data.profile.id, Number(v.person), v.from, v.note), "Saved", onClose)}>
      <Pick v={v} set={set} k="person" label="Mentor" empty="Choose" options={mentors.map((m) => ({ value: String(m.id), label: m.name }))} helper={mentors.length ? undefined : "Add mentors under Mentors and jury first."} />
      <Box v={v} set={set} k="from" label="From" type="date" />
      <Box v={v} set={set} k="note" label="Note" max={500} optional />
    </FormDialog>
  );
}
function EndMentor({ id, today, onClose }: { id: number; today: string } & Close) {
  const { v, set, pending, run } = useForm({ to: today });
  return <FormDialog open onOpenChange={(o) => !o && onClose()} title="The mentoring ends" pending={pending} onSubmit={() => run(() => endMentorAction(id, v.to), "Saved", onClose)}><Box v={v} set={set} k="to" label="Last day" type="date" /></FormDialog>;
}

// ---- Requirements ----

export function NeedsSection({ data }: P) {
  const [ask, setAsk] = useState<{ kind: "new" } | { kind: "note" | "close" | "open"; id: string } | null>(null);
  const close = () => setAsk(null);
  return (
    <Section title="Requirements" hint="Anything they need that is followed until it is closed." actions={data.manage && data.status === "ACTIVE" ? <Button type="button" variant="outline" onClick={() => setAsk({ kind: "new" })}>Add a requirement</Button> : null}>
      {data.more.needs.length ? (
        <ul className="flex flex-col gap-3">
          {data.more.needs.map((n) => (
            <li key={n.id} className="rounded-xl border p-3">
              <p className="font-semibold wrap-anywhere">{n.title} <Tag tone={n.closedOn ? "closed" : "soon"}>{n.closedOn ? `Closed on ${formatDate(n.closedOn)}` : "Open"}</Tag></p>
              <p className="text-sm text-muted-foreground">Asked on {formatDate(n.askedOn)}</p>
              {n.details ? <p className="whitespace-pre-line wrap-anywhere">{n.details}</p> : null}
              {n.notes.length ? <ul className="mt-2 flex flex-col gap-2">{n.notes.map((x) => <li key={x.id} className="rounded-lg bg-secondary/40 p-2 text-sm wrap-anywhere">{x.note} {x.file ? <a href={`/api/files/${x.file.id}`} target="_blank" rel="noreferrer" className={link}>{x.file.name}</a> : null}<span className="block text-muted-foreground">{x.by}, {stamp(x.at)}</span></li>)}</ul> : null}
              {data.manage ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {n.closedOn ? <Button type="button" size="sm" variant="ghost" onClick={() => setAsk({ kind: "open", id: n.id })}>Open it again</Button> : (
                    <><Button type="button" size="sm" variant="outline" onClick={() => setAsk({ kind: "note", id: n.id })}>Comment or file</Button><Button type="button" size="sm" variant="ghost" onClick={() => setAsk({ kind: "close", id: n.id })}>Close it</Button></>
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-muted-foreground">No requirements.</p>}
      {ask?.kind === "new" ? <NeedDialog data={data} onClose={close} /> : null}
      {ask?.kind === "note" ? <NoteDialog id={ask.id} env={data.uploadEnv} onClose={close} /> : null}
      {ask?.kind === "close" || ask?.kind === "open" ? <ReasonDialog title={ask.kind === "open" ? "Open it again" : "Close the requirement"} label={ask.kind === "open" ? "Reason" : "How it was settled"} submitLabel="Save" okMessage="Saved" act={(r) => closeNeedAction(ask.id, ask.kind === "open", r)} onClose={close} /> : null}
    </Section>
  );
}
function NeedDialog({ data, onClose }: P & Close) {
  const { v, set, pending, run } = useForm({ title: "", details: "", askedOn: data.today });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Add a requirement" pending={pending} onSubmit={() => run(() => addNeedAction(data.profile.id, v), "Saved", onClose)}>
      <Box v={v} set={set} k="title" label="What they need" max={200} />
      <Box v={v} set={set} k="askedOn" label="Asked on" type="date" />
      <Box v={v} set={set} k="details" label="Details" max={2000} rows={4} optional />
    </FormDialog>
  );
}
function NoteDialog({ id, env, onClose }: { id: string; env: P["data"]["uploadEnv"] } & Close) {
  const { v, set, pending, run } = useForm({ note: "" });
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Comment or file" pending={pending} onSubmit={() => run(() => commentNeedAction(id, v.note, file?.id ?? null), "Saved", onClose)}>
      <Box v={v} set={set} k="note" label="Comment" max={2000} rows={4} optional={!!file} />
      {file ? <p className="text-sm wrap-anywhere">File: {file.name}</p> : null}
      <FileDropzone env={env} multiple={false} id="need-file" onUploaded={(f) => f[0] && setFile({ id: f[0].id, name: f[0].name })} />
    </FormDialog>
  );
}

// ---- Services used ----

export function UsageSection({ data }: P) {
  const [adding, setAdding] = useState(false);
  const [gone, setGone] = useState<number | null>(null);
  const { usages } = data.more;
  return (
    <Section title="Services used" hint="A record of what they used and the discount they got. It is not a bill." actions={data.manage ? <Button type="button" variant="outline" onClick={() => setAdding(true)}>Add</Button> : null}>
      {usages.length ? (
        <>
          <ul className="flex flex-col divide-y rounded-xl border">
            {usages.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="min-w-0"><p className="font-medium wrap-anywhere">{u.service}: {rupees(u.amountPaise)}</p><p className="text-sm text-muted-foreground wrap-anywhere">{formatDate(u.usedOn)} · {u.qty} at {rupees(u.ratePaise)}{u.discountPct ? ` less ${u.discountPct}%` : ""}{u.note ? ` · ${u.note}` : ""}</p></div>
                {data.manage ? <Button type="button" size="sm" variant="ghost" onClick={() => setGone(u.id)}>Remove</Button> : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-base">In all: <strong>{rupees(usages.reduce((n, u) => n + u.amountPaise, 0))}</strong></p>
        </>
      ) : <p className="text-muted-foreground">Nothing recorded yet.</p>}
      {adding ? <UsageDialog data={data} onClose={() => setAdding(false)} /> : null}
      {gone != null ? <ReasonDialog title="Remove this line" submitLabel="Remove" okMessage="Removed" act={(r) => removeUsageAction(gone, r)} onClose={() => setGone(null)} /> : null}
    </Section>
  );
}
function UsageDialog({ data, onClose }: P & Close) {
  const { v, set, pending, run } = useForm({ usedOn: data.today, facilityId: "", service: "", qty: "1", rate: "", note: "" });
  const pct = data.more.facilities.find((f) => f.id === v.facilityId)?.pct ?? 0;
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Service used" pending={pending} onSubmit={() => run(() => addUsageAction(data.profile.id, v), "Saved", onClose)}>
      <Pick v={v} set={set} k="facilityId" label="Facility" empty="Another service" options={data.more.facilities.map((f) => ({ value: f.id, label: f.name }))} optional helper={pct ? `Their discount: ${pct}%.` : v.facilityId ? "No discount is set for this facility." : undefined} />
      {v.facilityId ? null : <Box v={v} set={set} k="service" label="Service" max={200} />}
      <div className="grid gap-4 sm:grid-cols-3">
        <Box v={v} set={set} k="usedOn" label="Day" type="date" />
        <Box v={v} set={set} k="qty" label="Quantity" max={12} />
        <Box v={v} set={set} k="rate" label="Usual rate (₹)" max={20} />
      </div>
      <Box v={v} set={set} k="note" label="Note" max={500} optional />
    </FormDialog>
  );
}

// ---- Feedback and alumni ----

export function FeedbackSection({ data }: P) {
  const [adding, setAdding] = useState(false);
  const { feedback, feedbackAverages, feedbackQuestions } = data.more;
  return (
    <Section title="Their feedback on Incubation" actions={data.manage ? <Button type="button" variant="outline" onClick={() => setAdding(true)}>Record feedback</Button> : null}>
      {feedback.length ? (
        <>
          <dl className="mb-3 grid gap-3 sm:grid-cols-4">{feedbackAverages.map((a) => <Fact key={a.question} label={a.question}>{a.average} of 5</Fact>)}</dl>
          <ul className="flex flex-col divide-y rounded-xl border">{feedback.map((f) => <li key={f.id} className="p-3 text-sm wrap-anywhere">{formatDate(f.onDay)}: {f.answers.map((a) => `${a.question} ${a.score}`).join(", ")}{f.comment ? `. ${f.comment}` : ""}</li>)}</ul>
        </>
      ) : <p className="text-muted-foreground">None yet.</p>}
      {adding ? <FeedbackDialog name={data.profile.name} given={null} questions={feedbackQuestions} save={(scores, comment) => addIncFeedbackAction(data.profile.id, { onDay: data.today, scores, comment })} onClose={() => setAdding(false)} /> : null}
    </Section>
  );
}
export function AlumniSection({ data }: P) {
  const [open, setOpen] = useState(false);
  if (data.status !== "GRADUATED") return null;
  const a = data.more.alumni;
  return (
    <Section title="Since they graduated" actions={data.manage ? <Button type="button" variant="outline" onClick={() => setOpen(true)}>{a ? "Update" : "Add details"}</Button> : null}>
      {a ? (
        <>
          <dl className="grid gap-3 sm:grid-cols-4"><Fact label="As of">{formatDate(a.asOf)}</Fact><Fact label="The company">{a.isRunning ? "Running" : "Not running"}</Fact><Fact label="Revenue">{a.revenue}</Fact><Fact label="Employees">{a.employees}</Fact></dl>
          {a.story ? <p className="mt-3 whitespace-pre-line wrap-anywhere">{a.story}</p> : null}
        </>
      ) : <p className="text-muted-foreground">No details yet.</p>}
      {open ? <AlumniDialog data={data} onClose={() => setOpen(false)} /> : null}
    </Section>
  );
}
function AlumniDialog({ data, onClose }: P & Close) {
  const a = data.more.alumni;
  const { v, set, pending, run } = useForm({ isRunning: a?.isRunning ?? true, revenue: a?.revenue ?? "", employees: a?.employees == null ? "" : String(a.employees), story: a?.story ?? "", asOf: data.today });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Since they graduated" pending={pending} onSubmit={() => run(() => saveAlumniAction(data.profile.id, v), "Saved", onClose)}>
      <Box v={v} set={set} k="asOf" label="As of" type="date" />
      <label className="flex min-h-11 items-center gap-3 text-base"><input type="checkbox" className="size-5" checked={v.isRunning} onChange={(e) => set({ isRunning: e.target.checked })} /> The company is running</label>
      <Box v={v} set={set} k="revenue" label="Revenue" max={120} optional helper="For example Rs 40 lakh in 2026-27." />
      <Box v={v} set={set} k="employees" label="Employees" max={6} optional />
      <Box v={v} set={set} k="story" label="Success story" max={4000} rows={5} optional />
    </FormDialog>
  );
}
