"use client";

import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { FormDialog, useAct } from "@/components/projects/ui";
import { addIncubateeAgreementAction, askExtensionAction, closeIncubateeAction, endIncubateeAgreementAction, receiveDepositAction, refundDepositAction, setDepositAction } from "@/lib/actions/incubation";
import { rupees } from "@/lib/admin/format";
import { formatDate } from "@/lib/format";
import type { IncAgreement, IncubateeView } from "@/lib/incubation-data";
import { lastDayOfStay, MONEY_MODES, monthsLater } from "@/lib/incubation/rules";
import { typedNumber } from "@/lib/quotes/strict-number";
import { Box, Pick } from "./ui";

type Close = { onClose: () => void };
const modes = MONEY_MODES.map((m) => ({ value: m, label: m }));

/** One dialog kept as an object of texts. */
function useForm<T extends Record<string, unknown>>(start: T) {
  const [v, setV] = useState(start);
  return { v, set: (p: Partial<T>) => setV((x) => ({ ...x, ...p })), ...useAct() };
}

export function AgreementDialog({ data, onClose }: { data: IncubateeView } & Close) {
  const { v, set, pending, run } = useForm({ spaceId: "", agreementNo: "", startsOn: data.today, endsOn: lastDayOfStay(data.today, data.more.stayMonths), areaSqFt: "", monthlyRent: "", deposit: "", notes: "" });
  const [file, setFile] = useState<{ id: string; name: string } | null>(null);
  return (
    <FormDialog open wide onOpenChange={(o) => !o && onClose()} title="Add an agreement" submitLabel="Add the agreement" pending={pending} onSubmit={() => run(() => addIncubateeAgreementAction({ ...v, tenantId: data.profile.id, fileId: file?.id ?? null }), "Agreement added", onClose)}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Pick v={v} set={set} k="spaceId" label="Space" empty="Choose the space" options={data.spaces.map((s) => ({ value: s.id, label: s.name }))} helper={data.spaces.length ? undefined : "No space is in the list yet. The Admin department adds the spaces."} />
        <Box v={v} set={set} k="agreementNo" label="Agreement number" max={40} optional />
        <Box v={v} set={(p) => set(p.startsOn ? { ...p, endsOn: lastDayOfStay(p.startsOn, data.more.stayMonths) } : p)} k="startsOn" label="Starts on" type="date" />
        <Box v={v} set={set} k="endsOn" label="Ends on" type="date" helper={`${data.more.stayMonths} months suggested. You can change it.`} />
        <Box v={v} set={set} k="monthlyRent" label="Monthly rent, in rupees" max={20} helper="Before GST." />
        <Box v={v} set={set} k="deposit" label="Refundable security deposit, in rupees" max={20} optional helper="Held, not billed: it has no GST." />
      </div>
      <Box v={v} set={set} k="notes" label="Notes" max={2000} rows={2} optional />
      {file ? <p className="text-sm wrap-anywhere">Agreement file: {file.name}</p> : null}
      <FileDropzone env={data.uploadEnv} multiple={false} id="inc-agreement" onUploaded={(f) => f[0] && setFile({ id: f[0].id, name: f[0].name })} hint="The signed agreement (optional), a PDF or a picture, up to 50 MB." />
    </FormDialog>
  );
}

export function EndDialog({ a, today, onClose }: { a: IncAgreement; today: string } & Close) {
  const { v, set, pending, run } = useForm({ on: today < a.endsOn ? today : a.endsOn, reason: "" });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`End the agreement for ${a.space}`} submitLabel="End the agreement" pending={pending} onSubmit={() => run(() => endIncubateeAgreementAction(a.id, v.on, v.reason), "Agreement ended", onClose)}>
      <Box v={v} set={set} k="on" label="Last day" type="date" />
      <Box v={v} set={set} k="reason" label="Reason" max={500} rows={3} />
    </FormDialog>
  );
}

export function ExtendDialog({ a, onClose }: { a: IncAgreement } & Close) {
  const { v, set, pending, run } = useForm({ months: "", reason: "" });
  const n = typedNumber(v.months);
  const good = Number.isInteger(n) && n >= 1 && n <= 60;
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Ask for a longer stay in ${a.space}`} description={`The agreement ends on ${formatDate(a.endsOn)}. It ends later only when the request is approved. The rent stays the same.`} submitLabel="Send for approval" pending={pending} onSubmit={() => run(() => askExtensionAction(a.id, good ? n : null, v.reason), "Sent for approval", onClose)}>
      <Box v={v} set={set} k="months" label="How many more months" max={2} helper={good ? `New end date: ${formatDate(monthsLater(a.endsOn, n))}` : "Whole months, from 1 to 60."} />
      <Box v={v} set={set} k="reason" label="Reason" max={500} rows={3} />
    </FormDialog>
  );
}

export function DepositDialog({ a, onClose }: { a: IncAgreement } & Close) {
  const { v, set, pending, run } = useForm({ amount: a.deposit ? String(a.deposit.amountPaise / 100) : "" });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Security deposit" submitLabel="Save" pending={pending} onSubmit={() => run(() => setDepositAction(a.id, v.amount), "Saved", onClose)}>
      <Box v={v} set={set} k="amount" label="Refundable deposit, in rupees" max={20} />
    </FormDialog>
  );
}

export function ReceiveDialog({ a, today, onClose }: { a: IncAgreement; today: string } & Close) {
  const { v, set, pending, run } = useForm({ on: today, mode: "", reference: "" });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Deposit received: ${rupees(a.deposit!.amountPaise)}`} submitLabel="Record it" pending={pending} onSubmit={() => run(() => receiveDepositAction(a.id, v), "Deposit recorded", onClose)}>
      <Box v={v} set={set} k="on" label="Received on" type="date" />
      <Pick v={v} set={set} k="mode" label="How" empty="Choose" options={modes} />
      <Box v={v} set={set} k="reference" label="Reference" max={80} optional helper="The bank or cheque number." />
    </FormDialog>
  );
}

export function RefundDialog({ a, today, onClose }: { a: IncAgreement; today: string } & Close) {
  const { v, set, pending, run } = useForm({ on: today, keep: "", keepReason: "", mode: "", reference: "" });
  const all = a.deposit!.amountPaise;
  const keep = v.keep.trim() ? typedNumber(v.keep, 2) : 0;
  const back = Number.isNaN(keep) ? null : all - Math.round(keep * 100);
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Refund the deposit of ${rupees(all)}`} submitLabel="Record the refund" pending={pending} onSubmit={() => run(() => refundDepositAction(a.id, v), "Refund recorded", onClose)}>
      <Box v={v} set={set} k="on" label="Refunded on" type="date" />
      <Box v={v} set={set} k="keep" label="Amount kept back, in rupees" max={20} optional helper={back != null && back >= 0 ? `Goes back to them: ${rupees(back)}` : "Not more than the deposit."} />
      {v.keep.trim() && keep !== 0 ? <Box v={v} set={set} k="keepReason" label="Why it is kept back" max={500} rows={2} /> : null}
      {back === 0 ? null : <Pick v={v} set={set} k="mode" label="How" empty="Choose" options={modes} />}
      <Box v={v} set={set} k="reference" label="Reference" max={80} optional />
    </FormDialog>
  );
}

export function LeaveDialog({ data, onClose }: { data: IncubateeView } & Close) {
  const { v, set, pending, run } = useForm({ how: "", on: data.today, reason: "" });
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`${data.profile.name} is leaving`} submitLabel="Save" pending={pending} onSubmit={() => run(() => closeIncubateeAction(data.profile.id, v.how, v.on, v.reason), "Saved", onClose)}>
      {data.unbilled.length ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">The last month has no rent bill yet: {data.unbilled.join("; ")}. Make it first (Rent bills), as no bill is made once they have left.</p> : null}
      <Pick v={v} set={set} k="how" label="How" empty="Choose" options={[{ value: "GRADUATED", label: "Graduated" }, { value: "LEFT", label: "Left" }]} />
      <Box v={v} set={set} k="on" label="Last day" type="date" />
      <Box v={v} set={set} k="reason" label="Note" max={500} rows={3} helper="For example: moved to their own factory." />
    </FormDialog>
  );
}
