"use client";

import { useState } from "react";
import { PageHeader } from "@/components/common/page-header";
import { HistoryList } from "@/components/documents/ui";
import { Fact, Notice, Section } from "@/components/maintenance/ui";
import { fieldCls, Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { cancelProgrammeAction, cancelRegistrationAction, giveCertificatesAction, saveAttendanceAction, saveFeedbackAction, sendProgrammeAction, takeBackProgrammeAction } from "@/lib/actions/training";
import { formatDate } from "@/lib/format";
import type { PersonView, ProgrammeView } from "@/lib/training-data";
import { kindLabel } from "@/lib/training/rules";
import { ImportDialog } from "./import-dialog";
import { LateNotice, MoneySection, TrainersSection } from "./money-and-trainers";
import { HallSection, PapersSection } from "./hall-and-papers";
import { BillDialog, FeedbackDialog, PersonDialog, ReceiptDialog } from "./person-dialogs";
import { ProgrammeForm } from "./programme-form";
import { money, ProgrammeTag, ReasonDialog } from "./ui";

type Open = { kind: "edit" | "send" | "back" | "cancel" | "add" | "bill" | "import" } | { kind: "person" | "drop" | "feedback" | "receipt"; r: PersonView } | null;

export function ProgrammeDetail({ data }: { data: ProgrammeView }) {
  const { p, manage } = data;
  const { pending, run } = useAct();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const live = p.status === "OPEN" || p.status === "FINISHED";
  const names = p.facultyIds.map((id) => data.faculty.find((f) => f.id === id)?.name).filter(Boolean).join(", ");
  const toBill = data.people.filter((r) => r.cancelled == null && !r.invoice && Number(r.fee) > 0);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={p.title}
        description={`${kindLabel(p.kind)} ${p.number}`}
        actions={
          manage ? (
            <>
              {p.status === "DRAFT" || live ? <Button type="button" variant="outline" onClick={() => setOpen({ kind: "edit" })}>Change</Button> : null}
              {p.status === "DRAFT" ? <Button type="button" onClick={() => setOpen({ kind: "send" })}>Send for approval</Button> : null}
              {p.status === "WAITING" ? <Button type="button" variant="outline" onClick={() => setOpen({ kind: "back" })}>Take back</Button> : null}
              {p.status === "DRAFT" || live ? <Button type="button" variant="ghost" onClick={() => setOpen({ kind: "cancel" })}>Cancel the programme</Button> : null}
            </>
          ) : null
        }
      />
      {p.status === "WAITING" ? <Notice>Next: {data.waitingFor || "waiting for approval"}. Registration opens once it is approved.</Notice> : null}
      {p.status === "DRAFT" && manage ? <Notice>Next: send it for approval. Registration opens once it is approved.</Notice> : null}
      {p.cancelReason ? <Notice tone="warn">Cancelled: {p.cancelReason}</Notice> : null}

      <LateNotice data={data} />

      <Section title="Details" actions={<ProgrammeTag status={p.status} />}>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Dates">{p.startsOn === p.endsOn ? formatDate(p.startsOn) : `${formatDate(p.startsOn)} to ${formatDate(p.endsOn)}`}</Fact>
          <Fact label="Timing">{p.timing}</Fact>
          <Fact label="Venue">{p.venue}</Fact>
          <Fact label="Seats">{`${data.taken} of ${p.seats} taken`}</Fact>
          <Fact label={p.payMethod === "LUMP" ? "Fee for the whole programme" : "Fee for one person"}>{Number(p.fee) > 0 ? `${money(p.fee)}${p.receiptOnly || !p.gstApplies ? "" : " + GST"}` : "Free"}</Fact>
          <Fact label="Billing">{Number(p.fee) > 0 ? (p.receiptOnly ? "Receipt only" : p.gstApplies ? "GST invoice" : "Invoice without GST") : "Nothing to bill"}</Fact>
          <Fact label="Faculty">{names}</Fact>
        </dl>
        {p.description ? <p className="mt-4 whitespace-pre-line text-base wrap-anywhere">{p.description}</p> : null}
      </Section>

      <HallSection data={data} />
      <PapersSection data={data} />

      {live || data.people.length ? (
        <Section
          title="People"
          actions={
            manage && live ? (
              <>
                {data.billable && toBill.length ? <Button type="button" variant="outline" onClick={() => setOpen({ kind: "bill" })}>Start an invoice</Button> : null}
                {live && !data.late.locked && data.taken < p.seats ? <Button type="button" variant="outline" onClick={() => setOpen({ kind: "import" })}>Import from Excel</Button> : null}
                {live && !data.late.locked ? <Button type="button" disabled={data.taken >= p.seats} onClick={() => setOpen({ kind: "add" })}>{data.taken >= p.seats ? "All seats taken" : "Register a person"}</Button> : null}
              </>
            ) : null
          }
        >
          {data.people.length ? (
            <ul className="flex flex-col divide-y rounded-xl border">
              {data.people.map((r) => <Person key={r.id} r={r} data={data} act={setOpen} />)}
            </ul>
          ) : (
            <p className="text-muted-foreground">Nobody is registered yet.</p>
          )}
        </Section>
      ) : null}

      <TrainersSection data={data} />
      {p.status !== "DRAFT" || data.money.lines.length || manage ? <MoneySection data={data} /> : null}
      {live && data.taken ? <Attendance key={data.markedDays.join()} data={data} /> : null}

      {live && data.taken ? (
        <Section
          title="Certificates"
          hint={`For everyone who attended ${data.minAttendancePct ? `at least ${data.minAttendancePct}% of the days` : "at least one day"}, on or after the last day.`}
          actions={manage && data.certificatesDue ? <Button type="button" disabled={pending} onClick={() => run(() => giveCertificatesAction(p.id), "Certificates given")}>Give {data.certificatesDue} {data.certificatesDue === 1 ? "certificate" : "certificates"}</Button> : null}
        >
          <p className="text-base">{data.people.filter((r) => r.certificateNo).length} given{data.certificatesDue ? `, ${data.certificatesDue} waiting` : ""}.</p>
        </Section>
      ) : null}

      {data.averages.length ? (
        <Section title="Feedback" hint="Average marks out of 5.">
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {data.averages.map((a) => <Fact key={a.question} label={a.question}>{`${a.average} (${a.count} ${a.count === 1 ? "person" : "people"})`}</Fact>)}
          </dl>
          {data.people.some((r) => r.feedback?.comment && r.cancelled == null) ? (
            <ul className="mt-4 flex flex-col gap-2">
              {data.people.filter((r) => r.feedback?.comment && r.cancelled == null).map((r) => <li key={r.id} className="rounded-xl border p-3 text-base wrap-anywhere">{r.feedback!.comment} <span className="text-sm text-muted-foreground">{r.name}</span></li>)}
            </ul>
          ) : null}
        </Section>
      ) : null}

      <Section title="History">
        <HistoryList rows={data.history} />
      </Section>

      {open?.kind === "edit" ? <ProgrammeForm id={p.id} approved={live} faculty={data.faculty} onClose={close} value={{ kind: p.kind, title: p.title, description: p.description, startsOn: p.startsOn, endsOn: p.endsOn, timing: p.timing, venue: p.venue, seats: String(p.seats), payMethod: p.payMethod, fee: Number(p.fee) ? String(Number(p.fee)) : "", receiptOnly: p.receiptOnly, gstApplies: p.gstApplies, facultyIds: p.facultyIds }} /> : null}
      {open?.kind === "send" ? <ReasonDialog title="Send for approval" label="Note for the approvers" submitLabel="Send" okMessage="Sent for approval" act={(n) => sendProgrammeAction(p.id, n)} onClose={close} /> : null}
      {open?.kind === "back" ? <ReasonDialog title="Take back" description="The programme becomes a draft again." submitLabel="Take back" okMessage="Taken back" act={(n) => takeBackProgrammeAction(p.id, n)} onClose={close} /> : null}
      {open?.kind === "cancel" ? <ReasonDialog title="Cancel the programme" submitLabel="Cancel the programme" okMessage="Programme cancelled" act={(n) => cancelProgrammeAction(p.id, n)} onClose={close} /> : null}
      {open?.kind === "drop" ? <ReasonDialog title={`Cancel ${open.r.name}'s registration`} submitLabel="Cancel the registration" okMessage="Registration cancelled" act={(n) => cancelRegistrationAction(open.r.id, n)} onClose={close} /> : null}
      {open?.kind === "import" ? <ImportDialog programmeId={p.id} onClose={close} /> : null}
      {open?.kind === "add" ? <PersonDialog programmeId={p.id} r={null} lump={p.payMethod === "LUMP"} fee={p.payMethod === "LUMP" ? "0" : p.fee} onClose={close} /> : null}
      {open?.kind === "person" ? <PersonDialog programmeId={p.id} r={open.r} lump={p.payMethod === "LUMP"} fee={open.r.fee} onClose={close} /> : null}
      {open?.kind === "feedback" ? <FeedbackDialog name={open.r.name} given={open.r.feedback} questions={data.questions} save={(s, c) => saveFeedbackAction(open.r.id, s, c)} onClose={close} /> : null}
      {open?.kind === "receipt" ? <ReceiptDialog r={open.r} programmeId={p.id} fee={p.fee} today={data.today} onClose={close} /> : null}
      {open?.kind === "bill" ? <BillDialog programmeId={p.id} people={toBill} companies={data.companies} homeState={data.homeState} onClose={close} /> : null}
    </div>
  );
}

function Person({ r, data, act }: { r: PersonView; data: ProgrammeView; act: (o: Open) => void }) {
  const live = data.manage && (data.p.status === "OPEN" || data.p.status === "FINISHED") && r.cancelled == null;
  const paper = "inline-flex min-h-11 items-center text-primary underline";
  return (
    <li className="flex flex-col gap-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold wrap-anywhere">{r.name}</span>
        {r.cancelled != null ? <Tag tone="cancelled">Cancelled</Tag> : null}
        {r.cancelled == null && Number(r.fee) > 0 ? r.receipt ? <Tag tone="ok">Paid</Tag> : r.invoice ? <Tag tone={r.invoice.state === "Paid" ? "ok" : "soon"}>{r.invoice.state}</Tag> : <Tag>Not billed</Tag> : null}
        {r.certificateNo ? <Tag tone="ok">Certificate</Tag> : null}
      </div>
      <p className="text-sm text-muted-foreground wrap-anywhere">
        {[r.designation, r.organisation, r.phone, r.email, Number(r.fee) > 0 ? money(r.fee) : "Free", `${r.present.length} of ${data.days.length} days attended`].filter(Boolean).join(" · ")}
      </p>
      {r.cancelled ? <p className="text-sm wrap-anywhere">Reason: {r.cancelled}</p> : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {r.invoice ? r.invoice.href ? <a className={paper} href={r.invoice.href}>{r.invoice.label}</a> : <span className="text-sm">{r.invoice.label}</span> : null}
        {r.receipt ? <a className={paper} href={`/training/receipts/${r.id}/pdf`} target="_blank" rel="noreferrer">Receipt</a> : null}
        {r.certificateNo ? <a className={paper} href={`/training/certificates/${r.id}/pdf`} target="_blank" rel="noreferrer">Certificate</a> : null}
        {live ? (
          <>
            {data.p.receiptOnly && Number(r.fee) > 0 && !r.receipt ? <Button type="button" size="sm" variant="outline" onClick={() => act({ kind: "receipt", r })}>Record the payment</Button> : null}
            {r.present.length ? <Button type="button" size="sm" variant="outline" onClick={() => act({ kind: "feedback", r })}>{r.feedback ? "Change feedback" : "Feedback"}</Button> : null}
            <Button type="button" size="sm" variant="ghost" onClick={() => act({ kind: "person", r })}>Change</Button>
            {!r.certificateNo && !r.invoice ? <Button type="button" size="sm" variant="ghost" onClick={() => act({ kind: "drop", r })}>Cancel</Button> : null}
          </>
        ) : null}
      </div>
    </li>
  );
}

function Attendance({ data }: { data: ProgrammeView }) {
  const { pending, run } = useAct();
  const days = data.days.filter((d) => d <= data.today);
  const people = data.people.filter((r) => r.cancelled == null);
  const [day, setDay] = useState(days.find((d) => !data.markedDays.includes(d)) ?? days.at(-1) ?? "");
  const marked = (d: string) => new Set(people.filter((r) => r.present.includes(d)).map((r) => r.id));
  const [here, setHere] = useState(() => marked(day));
  if (!days.length) return <Section title="Attendance"><p className="text-muted-foreground">Attendance is marked from the first day, {formatDate(data.p.startsOn)}.</p></Section>;
  const pick = (d: string) => { setDay(d); setHere(marked(d)); };
  const flip = (id: string, on: boolean) => setHere((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  return (
    <Section title="Attendance" hint={`${data.markedDays.length} of ${data.days.length} days marked.`}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <select aria-label="Day" value={day} onChange={(e) => pick(e.target.value)} className={`${fieldCls} sm:w-72`}>
          {days.map((d) => <option key={d} value={d}>{formatDate(d)}{data.markedDays.includes(d) ? " (marked)" : ""}</option>)}
        </select>
        {data.manage ? <Button type="button" variant="outline" onClick={() => setHere(new Set(people.map((r) => r.id)))}>Everyone present</Button> : null}
        <span className="text-sm text-muted-foreground">{here.size} of {people.length} present</span>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {people.map((r) => (
          <li key={r.id}>
            <label className="flex min-h-11 items-center gap-3 rounded-xl border px-3 py-2 text-base">
              <input type="checkbox" className="size-5 shrink-0" disabled={!data.manage} checked={here.has(r.id)} onChange={(e) => flip(r.id, e.target.checked)} />
              <span className="min-w-0 wrap-anywhere">{r.name}</span>
            </label>
          </li>
        ))}
      </ul>
      {data.manage ? <div className="mt-4 flex justify-end"><Button type="button" disabled={pending} onClick={() => run(() => saveAttendanceAction(data.p.id, day, [...here]), "Attendance saved")}>{pending ? "Saving…" : "Save the attendance"}</Button></div> : null}
    </Section>
  );
}
