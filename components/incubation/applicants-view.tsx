"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { HistoryList } from "@/components/documents/ui";
import { Fact, Section } from "@/components/maintenance/ui";
import { fieldCls, FormDialog, Tag, useAct } from "@/components/projects/ui";
import { ReasonDialog } from "@/components/training/ui";
import { Button } from "@/components/ui/button";
import { saveApplicantAction, withdrawApplicantAction } from "@/lib/actions/incubation-more";
import { formatDate } from "@/lib/format";
import type { ApplicantsView, ApplicantView } from "@/lib/incubation-more-data";
import { APPLICANT_STATUS, type ApplicantStatus, ROUND_RESULT, ROUND_STATUS } from "@/lib/incubation/rules";
import { EMPTY, IncubateeForm } from "./incubatee-list";
import { ApplicantTag, Box, Pick } from "./ui";

type Form = ApplicantView["a"];

function ApplicantForm({ id, value, stages, onClose, onCreated }: { id: string | null; value: Form; stages: string[]; onClose: () => void; onCreated?: (id: string) => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState(value);
  const set = (p: Partial<Form>) => setV((x) => ({ ...x, ...p }));
  return (
    <FormDialog open wide onOpenChange={(o) => !o && onClose()} title={id ? "Change the details" : "New enquiry"} pending={pending} onSubmit={() => run(() => saveApplicantAction(id, v), "Saved", (r) => { onClose(); onCreated?.(r.id); })}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Box v={v} set={set} k="name" label="Name of the start-up" max={120} />
        <Box v={v} set={set} k="askedOn" label="Asked on" type="date" />
        <Box v={v} set={set} k="founders" label="Founders" optional />
        <Box v={v} set={set} k="contactName" label="Contact person" optional />
        <Box v={v} set={set} k="phone" label="Phone" max={40} optional helper="A phone number or an email is needed." />
        <Box v={v} set={set} k="email" label="Email" max={120} optional />
        <Box v={v} set={set} k="sector" label="Sector" max={120} optional />
        <Pick v={v} set={set} k="stage" label="Stage" empty="Not chosen" options={[...new Set([v.stage, ...stages])].filter(Boolean).map((s) => ({ value: s, label: s }))} optional />
      </div>
      <Box v={v} set={set} k="about" label="What they do" max={2000} rows={4} optional />
    </FormDialog>
  );
}

export function ApplicantList({ data }: { data: ApplicantsView }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState("");
  const [status, setStatus] = useState<ApplicantStatus | "OPEN" | "">("OPEN");
  const f = find.trim().toLowerCase();
  const rows = data.rows.filter((r) => (!f || `${r.name} ${r.sector} ${r.founders}`.toLowerCase().includes(f)) && (status === "OPEN" ? r.status === "ENQUIRY" || r.status === "SELECTED" : !status || r.status === status));
  return (
    <div>
      <PageHeader title="Start-ups asking to join" description="An enquiry meets the jury, and joins once it is selected." actions={data.manage ? <Button type="button" onClick={() => setAdding(true)}><Plus aria-hidden /> New enquiry</Button> : null} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <input type="search" aria-label="Find a start-up" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find by name, founder or sector" className={fieldCls} autoComplete="off" />
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={fieldCls}>
          <option value="OPEN">Enquiries and selected</option>
          <option value="">All</option>
          {(Object.keys(APPLICANT_STATUS) as ApplicantStatus[]).map((s) => <option key={s} value={s}>{APPLICANT_STATUS[s]}</option>)}
        </select>
      </div>
      {rows.length ? (
        <ul className="flex flex-col divide-y rounded-2xl border bg-card">
          {rows.map((r) => (
            <li key={r.id}>
              <Link href={`/incubation/applicants/${r.id}`} className="flex flex-col gap-1 p-4 hover:bg-secondary/50">
                <span className="flex flex-wrap items-center gap-2"><span className="min-w-0 font-semibold text-primary wrap-anywhere">{r.name}</span><ApplicantTag status={r.status} />{r.round ? <Tag tone="info">Jury on {formatDate(r.round)}</Tag> : null}</span>
                <span className="text-sm text-muted-foreground wrap-anywhere">{[r.founders, r.sector, `asked on ${formatDate(r.askedOn)}`].filter(Boolean).join(" · ")}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="rounded-2xl border bg-card p-6 text-muted-foreground">{data.rows.length ? "Nobody matches." : "No enquiries yet."}</p>}
      {adding ? <ApplicantForm id={null} stages={data.stages} value={{ name: "", contactName: "", phone: "", email: "", founders: "", sector: "", stage: "", about: "", askedOn: data.today }} onClose={() => setAdding(false)} onCreated={(id) => router.push(`/incubation/applicants/${id}`)} /> : null}
    </div>
  );
}

export function ApplicantDetail({ data }: { data: ApplicantView }) {
  const router = useRouter();
  const [ask, setAsk] = useState<"edit" | "withdraw" | "back" | "join" | null>(null);
  const close = () => setAsk(null);
  const { a, status } = data;
  const open = status === "ENQUIRY" || status === "SELECTED";
  const planned = data.rounds.find((r) => r.status === "PLANNED" && !r.result);
  const next = status === "SELECTED" ? "Next: they join, and the registration fee is then due." : status === "ENQUIRY" ? (planned ? `Next: the jury meets them on ${formatDate(planned.onDay)}.` : "Next: put them on a jury round.") : "";
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/incubation/applicants" className="font-medium text-primary underline-offset-2 hover:underline">← All start-ups asking to join</Link>
        <PageHeader title={a.name} description={data.closeReason || undefined} actions={data.manage ? (
          <div className="flex flex-wrap gap-2">
            {status !== "JOINED" ? <Button type="button" variant="outline" onClick={() => setAsk("edit")}>Change</Button> : null}
            {open ? <Button type="button" variant="ghost" onClick={() => setAsk("withdraw")}>They withdrew</Button> : null}
            {status === "REJECTED" || status === "WITHDRAWN" ? <Button type="button" variant="outline" onClick={() => setAsk("back")}>Look at them again</Button> : null}
            {status === "SELECTED" ? <Button type="button" onClick={() => setAsk("join")}>They join</Button> : null}
          </div>
        ) : null} />
        <ApplicantTag status={status} />
        {next ? <p className="mt-2 text-base">{next} {status === "ENQUIRY" && !planned ? <Link href="/incubation/jury" className="font-medium text-primary underline">Jury rounds</Link> : null}</p> : null}
        {data.tenantId ? <p className="mt-2"><Link href={`/incubation/${data.tenantId}`} className="font-medium text-primary underline">Open the incubatee</Link></p> : null}
      </div>
      <Section title="Details">
        <dl className="grid gap-3 sm:grid-cols-3">
          <Fact label="Asked on">{formatDate(a.askedOn)}</Fact><Fact label="Founders">{a.founders}</Fact><Fact label="Contact person">{a.contactName}</Fact>
          <Fact label="Phone">{a.phone}</Fact><Fact label="Email">{a.email}</Fact><Fact label="Sector">{a.sector}</Fact><Fact label="Stage">{a.stage}</Fact>
        </dl>
        {a.about ? <p className="mt-3 whitespace-pre-line wrap-anywhere">{a.about}</p> : null}
      </Section>
      {data.rounds.length ? (
        <Section title="Jury">
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.rounds.map((r) => (
              <li key={r.id} className="p-3 wrap-anywhere">
                <p className="font-medium">{formatDate(r.onDay)}, {r.venue}: {r.result ? ROUND_RESULT[r.result] : ROUND_STATUS[r.status]}</p>
                {r.marks.length ? <p className="text-sm text-muted-foreground">{r.marks.map((m) => `${m.criterion} ${m.score}`).join(", ")}</p> : null}
                {r.remarks ? <p className="text-sm">{r.remarks}</p> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section title="History"><HistoryList rows={data.history} /></Section>
      {ask === "edit" ? <ApplicantForm id={data.id} value={a} stages={data.stages} onClose={close} /> : null}
      {ask === "withdraw" || ask === "back" ? <ReasonDialog title={ask === "back" ? "Look at them again" : "They withdrew"} submitLabel="Save" okMessage="Saved" act={(r) => withdrawApplicantAction(data.id, ask === "back", r)} onClose={close} /> : null}
      {ask === "join" ? <IncubateeForm id={null} join={{ applicantId: data.id, fee: data.fee }} stages={data.stages} value={{ ...EMPTY, name: a.name, contactName: a.contactName, phone: a.phone, email: a.email, founders: a.founders, sector: a.sector, stage: a.stage, about: a.about, joinedOn: data.today }} onClose={close} onCreated={(id) => router.push(`/incubation/${id}`)} /> : null}
    </div>
  );
}
