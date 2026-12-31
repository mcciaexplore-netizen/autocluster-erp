"use client";

import Link from "next/link";
import { useState } from "react";
import { BillCard } from "@/components/admin/bills-view";
import { AgreementTag, Fact, Section } from "@/components/admin/ui";
import { PageHeader } from "@/components/common/page-header";
import { HistoryList } from "@/components/documents/ui";
import { stamp, Tag } from "@/components/projects/ui";
import { ReasonDialog } from "@/components/training/ui";
import { Button } from "@/components/ui/button";
import { bringBackIncubateeAction, takeBackExtensionAction, undoDepositReceiptAction } from "@/lib/actions/incubation";
import { rupees } from "@/lib/admin/format";
import { formatDate } from "@/lib/format";
import type { IncAgreement, IncubateeView } from "@/lib/incubation-data";
import { EXTENSION_STATUS } from "@/lib/incubation/rules";
import { AgreementDialog, DepositDialog, EndDialog, ExtendDialog, LeaveDialog, ReceiveDialog, RefundDialog } from "./agreement-dialogs";
import { IncubateeForm } from "./incubatee-list";
import { AlumniSection, FeedbackSection, FeeSection, MentorsSection, NeedsSection, UsageSection } from "./incubatee-more";
import { RequestCard, RequestDialog } from "./requests-view";
import { DepositTag, ProfileTag } from "./ui";

const link = "font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";
const XTONE = { WAITING: "soon", APPROVED: "ok", REJECTED: "late", CANCELLED: "cancelled" } as const;

function Agreement({ a, data }: { a: IncAgreement; data: IncubateeView }) {
  const [ask, setAsk] = useState<"end" | "extend" | "deposit" | "receive" | "refund" | "undo" | null>(null);
  const [back, setBack] = useState<string | null>(null);
  const close = () => setAsk(null);
  const ext = data.extensions.filter((x) => x.agreementId === a.id);
  const waiting = ext.some((x) => x.status === "WAITING");
  const running = a.status === "ACTIVE";
  const over = !running || a.endsOn < data.today;
  const d = a.deposit;
  return (
    <li className="flex flex-col gap-3 rounded-xl border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 text-base font-semibold wrap-anywhere">{a.space}</p>
        <AgreementTag state={a.state} />
        {d ? <DepositTag status={d.status} /> : null}
      </div>
      <dl className="grid gap-3 sm:grid-cols-3">
        <Fact label="Period">{formatDate(a.startsOn)} to {formatDate(a.endsOn)}</Fact>
        <Fact label="Rent now">{rupees(a.rentNowPaise)} a month</Fact>
        <Fact label="Agreement number">{a.agreementNo}</Fact>
        {a.endedOn ? <Fact label="Ended on">{formatDate(a.endedOn)}: {a.endReason}</Fact> : null}
        {a.file ? <Fact label="Agreement file"><a href={`/api/files/${a.file.id}`} target="_blank" rel="noreferrer" className={link}>{a.file.name}</a></Fact> : null}
        {a.notes ? <Fact label="Notes">{a.notes}</Fact> : null}
      </dl>
      {data.manage && running ? (
        <div className="flex flex-wrap gap-2">
          {waiting ? null : <Button type="button" variant="outline" onClick={() => setAsk("extend")}>Ask for a longer stay</Button>}
          <Button type="button" variant="ghost" onClick={() => setAsk("end")}>End the agreement</Button>
        </div>
      ) : null}
      {ext.length ? (
        <ul className="flex flex-col gap-2">
          {ext.map((x) => (
            <li key={x.id} className="rounded-lg bg-secondary/40 p-3 text-sm wrap-anywhere">
              <span className="font-medium">{x.months} more month{x.months === 1 ? "" : "s"}, to {formatDate(x.newEndsOn)}</span> <Tag tone={XTONE[x.status]}>{EXTENSION_STATUS[x.status]}</Tag>
              <p>{x.reason}</p>
              <p className="text-muted-foreground">Asked by {x.by}, {stamp(x.at)}{x.waitingFor ? ` · Next: ${x.waitingFor}` : ""}</p>
              {data.manage && x.status === "WAITING" ? <Button type="button" size="sm" variant="ghost" onClick={() => setBack(x.id)}>Take it back</Button> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="rounded-lg bg-secondary/40 p-3 text-sm">
        <p className="font-medium">Security deposit: {d ? rupees(d.amountPaise) : "none"}</p>
        {d?.receivedOn ? <p className="wrap-anywhere">Received on {formatDate(d.receivedOn)}, {d.receivedMode} {d.receivedRef}</p> : null}
        {d?.refundedOn ? <p className="wrap-anywhere">Settled on {formatDate(d.refundedOn)}: {rupees(d.refundPaise)} refunded{d.refundMode ? `, ${d.refundMode} ${d.refundRef}` : ""}{d.deductPaise ? `; ${rupees(d.deductPaise)} kept back: ${d.deductReason}` : ""}</p> : null}
        <div className="mt-1 flex flex-wrap gap-2">
          {data.manage && !d?.receivedOn ? <Button type="button" size="sm" variant="ghost" onClick={() => setAsk("deposit")}>{d ? "Change the amount" : "Add a deposit"}</Button> : null}
          {data.money && d?.status === "DUE" ? <Button type="button" size="sm" onClick={() => setAsk("receive")}>Record it as received</Button> : null}
          {data.money && d?.status === "HELD" && over ? <Button type="button" size="sm" onClick={() => setAsk("refund")}>Refund it</Button> : null}
          {data.money && d?.status === "HELD" ? <Button type="button" size="sm" variant="ghost" onClick={() => setAsk("undo")}>Undo the receipt</Button> : null}
          {d?.status === "DUE" && !data.money ? <p className="text-muted-foreground">Accounts record it when it is received.</p> : null}
          {d?.status === "HELD" && over && !data.money ? <p className="text-muted-foreground">Accounts record the refund.</p> : null}
        </div>
      </div>
      {ask === "end" ? <EndDialog a={a} today={data.today} onClose={close} /> : null}
      {ask === "extend" ? <ExtendDialog a={a} onClose={close} /> : null}
      {ask === "deposit" ? <DepositDialog a={a} onClose={close} /> : null}
      {ask === "receive" ? <ReceiveDialog a={a} today={data.today} onClose={close} /> : null}
      {ask === "refund" ? <RefundDialog a={a} today={data.today} onClose={close} /> : null}
      {ask === "undo" ? <ReasonDialog title="Undo the receipt" submitLabel="Undo it" okMessage="The receipt was undone" act={(r) => undoDepositReceiptAction(a.id, r)} onClose={close} /> : null}
      {back ? <ReasonDialog title="Take back the request" submitLabel="Take it back" okMessage="Taken back" act={(r) => takeBackExtensionAction(back, r)} onClose={() => setBack(null)} /> : null}
    </li>
  );
}

export function IncubateeDetail({ data }: { data: IncubateeView }) {
  const [ask, setAsk] = useState<"edit" | "agreement" | "leave" | "back" | "request" | null>(null);
  const close = () => setAsk(null);
  const p = data.profile;
  const here = data.status === "ACTIVE";
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/incubation" className={link}>← All incubatees</Link>
        <PageHeader
          title={p.name}
          description={data.leftOn ? `${formatDate(data.leftOn)}: ${data.leftReason}` : undefined}
          actions={data.manage ? (here ? <><Button type="button" variant="outline" onClick={() => setAsk("edit")}>Change the details</Button><Button type="button" variant="ghost" onClick={() => setAsk("leave")}>They are leaving</Button></> : <Button type="button" variant="outline" onClick={() => setAsk("back")}>Bring them back</Button>) : null}
        />
        <ProfileTag status={data.status} /> {data.more.applicantId ? <Link href={`/incubation/applicants/${data.more.applicantId}`} className={link}>Their enquiry and the jury</Link> : null}
      </div>
      <Section title="Profile">
        <dl className="grid gap-3 sm:grid-cols-3">
          <Fact label="With us from">{formatDate(p.joinedOn)}</Fact>
          <Fact label="Founders">{p.founders}</Fact>
          <Fact label="Contact person">{p.contactName}</Fact>
          <Fact label="Phone">{p.phone}</Fact>
          <Fact label="Email">{p.email}</Fact>
          <Fact label="Sector">{p.sector}</Fact>
          <Fact label="Stage">{p.stage}</Fact>
          <Fact label="Seats they use">{p.seats}</Fact>
          <Fact label="Start-up recognition number">{p.startupNo}</Fact>
          <Fact label="PAN">{p.pan}</Fact>
          <Fact label="GST number">{p.gstin}</Fact>
          <Fact label="Address">{p.address}</Fact>
        </dl>
        {p.about ? <p className="mt-3 whitespace-pre-line wrap-anywhere">{p.about}</p> : null}
      </Section>
      <AlumniSection data={data} />
      <FeeSection data={data} />
      <MentorsSection data={data} />
      <Section title="Agreements" hint="The space, the rent, the deposit and a longer stay." actions={data.manage && here ? <Button type="button" onClick={() => setAsk("agreement")}>Add an agreement</Button> : null}>
        {data.agreements.length ? <ul className="flex flex-col gap-3">{data.agreements.map((a) => <Agreement key={a.id} a={a} data={data} />)}</ul> : <p className="text-muted-foreground">No agreement yet.</p>}
        <p className="mt-3 text-sm text-muted-foreground">The Admin department keeps the electricity, the meter readings and a change of rent. {data.adminLink ? <Link href={data.adminLink} className={link}>Open them in Admin</Link> : null}</p>
      </Section>
      <Section title="Service requests" actions={data.manage && here ? <Button type="button" onClick={() => setAsk("request")}>New request</Button> : null}>
        {data.requests.length ? <ul className="flex flex-col gap-3">{data.requests.map((r) => <RequestCard key={r.id} r={r} manage={data.manage} categories={data.categories} />)}</ul> : <p className="text-muted-foreground">No service requests yet.</p>}
      </Section>
      <NeedsSection data={data} />
      <UsageSection data={data} />
      <Section title="Rent bills" hint={data.billedHere ? undefined : `${data.entityName} bills the incubatees, so no bill is made here.`}>
        <dl className="mb-3 grid gap-3 sm:grid-cols-4">
          <Fact label="Billed">{rupees(data.totals.billedPaise)}</Fact>
          <Fact label="Received">{rupees(data.totals.receivedPaise)}</Fact>
          <Fact label="Owed now">{rupees(data.totals.owedPaise)}</Fact>
          <Fact label="Paid in advance">{rupees(data.totals.advancePaise)}</Fact>
        </dl>
        {data.bills.length ? <ul className="flex flex-col gap-3">{data.bills.map((b) => <BillCard key={b.id} b={b} can={{ manage: false, seeInvoice: data.seeInvoice }} showTenant={false} />)}</ul> : <p className="text-muted-foreground">No rent bill yet.</p>}
      </Section>
      <FeedbackSection data={data} />
      <Section title="History"><HistoryList rows={data.history} /></Section>
      {ask === "edit" ? <IncubateeForm id={p.id} value={p} stages={data.stages} onClose={close} /> : null}
      {ask === "agreement" ? <AgreementDialog data={data} onClose={close} /> : null}
      {ask === "leave" ? <LeaveDialog data={data} onClose={close} /> : null}
      {ask === "back" ? <ReasonDialog title={`Bring back ${p.name}`} submitLabel="Bring them back" okMessage="They are with us again" act={(r) => bringBackIncubateeAction(p.id, r)} onClose={close} /> : null}
      {ask === "request" ? <RequestDialog tenantId={p.id} categories={data.categories} onClose={close} /> : null}
    </div>
  );
}
