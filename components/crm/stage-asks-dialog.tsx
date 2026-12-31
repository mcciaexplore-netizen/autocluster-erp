"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { StageAnswers } from "@/lib/actions/crm";
import { gstinProblem } from "@/lib/validation/customer";
import { CONFIRMATION_KINDS, CONFIRMATION_NOTE_MIN, STATE_NEEDED, type AsksPrefill, type StageAsk } from "@/lib/crm/stage-asks";
import { stateByCode } from "@/lib/india";
import { parseRupeesStrict } from "@/lib/quotes/strict-number";
import { todayInIndia } from "@/lib/tickets";
import { cn } from "@/lib/utils";
import { StateSelect } from "./state-select";

export interface AsksRequest {
  stageName: string;
  needs: StageAsk[];
  prefill?: AsksPrefill;
}

/**
 * The questions a stage asks before an enquiry moves into it: the company's GST details, what is still pending from the customer,
 * and how the customer confirmed (PO, email or advance payment, with a note). Only the unanswered ones are shown.
 */
export function StageAsksDialog({ request, pending, onCancel, onConfirm }: { request: AsksRequest | null; pending?: boolean; onCancel: () => void; onConfirm: (a: NonNullable<StageAnswers>) => void }) {
  return (
    <Dialog open={!!request} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent>{request ? <Body request={request} pending={pending} onCancel={onCancel} onConfirm={onConfirm} /> : null}</DialogContent>
    </Dialog>
  );
}

function Body({ request, pending, onCancel, onConfirm }: { request: AsksRequest; pending?: boolean; onCancel: () => void; onConfirm: (a: NonNullable<StageAnswers>) => void }) {
  const { needs, prefill } = request;
  const [registered, setRegistered] = useState<"yes" | "no" | "">(prefill?.gstRegistered == null ? "" : prefill.gstRegistered ? "yes" : "no");
  const [gstin, setGstin] = useState(prefill?.gstin ?? "");
  const [stateCode, setStateCode] = useState(prefill?.stateCode ?? "");
  const [pend, setPend] = useState(prefill?.pending ?? "");
  const [kind, setKind] = useState("");
  const [note, setNote] = useState("");
  const [poNumber, setPoNumber] = useState("");
  const [poDate, setPoDate] = useState("");
  const [poAmount, setPoAmount] = useState("");
  const [poFile, setPoFile] = useState<{ id: string; name: string } | null>(null);
  const isPo = needs.includes("confirmation") && kind === "PO";
  const [touched, setTouched] = useState(false);

  const askState = needs.includes("gst") && registered === "no" && !prefill?.outsideIndia;
  const gstState = registered === "yes" && !gstinProblem(gstin.trim().toUpperCase()) ? stateByCode(gstin.trim().slice(0, 2))?.name : null;
  const errors = {
    state: askState && !stateByCode(stateCode) ? STATE_NEEDED : undefined,
    gst: !needs.includes("gst") ? undefined : !registered ? "Please say whether the company is registered under GST." : registered === "yes" ? (gstinProblem(gstin.trim().toUpperCase()) ?? undefined) : undefined,
    pending: needs.includes("pending") && pend.trim().length < 3 ? "Please write what is still pending, or “Nothing pending”." : undefined,
    kind: needs.includes("confirmation") && !kind ? "Please choose how the customer confirmed." : undefined,
    note: needs.includes("confirmation") && note.trim().length < CONFIRMATION_NOTE_MIN ? "Please write a few words, e.g. what was agreed or who sent it." : undefined,
    poNumber: isPo && !poNumber.trim() ? "Please enter the PO number." : undefined,
    poDate: isPo && !poDate ? "Please choose the date on the PO." : undefined,
    poAmount: isPo && !parseRupeesStrict(poAmount) ? "Please enter the PO amount in rupees, e.g. 85000." : undefined,
  };
  const bad = Object.values(errors).some(Boolean);
  const show = touched;

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (bad) return;
        const a: NonNullable<StageAnswers> = {};
        if (needs.includes("gst")) a.gst = { registered: registered === "yes", gstin: registered === "yes" ? gstin.trim().toUpperCase() : null, stateCode: askState ? stateCode : null };
        if (needs.includes("pending")) a.pending = pend.trim();
        if (needs.includes("confirmation")) a.confirmation = { kind, note: note.trim(), po: isPo ? { number: poNumber.trim(), date: poDate, amount: poAmount.trim(), fileId: poFile?.id ?? null } : null };
        onConfirm(a);
      }}
    >
      <DialogHeader>
        <DialogTitle>Before moving to {request.stageName}</DialogTitle>
        <DialogDescription>This stage needs a few details first. The enquiry moves once you save them.</DialogDescription>
      </DialogHeader>

      {needs.includes("gst") ? (
        <div className="flex flex-col gap-3 rounded-xl border p-3">
          <p className="text-base font-medium">GST details</p>
          <div role="group" aria-label="Registered under GST?" className="flex gap-2">
            {(["yes", "no"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={registered === v}
                onClick={() => setRegistered(v)}
                className={cn("inline-flex h-11 min-w-28 items-center justify-center rounded-xl border px-4 font-medium", registered === v ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary/40")}
              >
                {v === "yes" ? "GST registered" : "Not registered"}
              </button>
            ))}
          </div>
          {registered === "yes" ? (
            <Field label="GST number" required error={show ? errors.gst : undefined} helper={gstState ? `State: ${gstState}, from the GST number` : "15 characters, e.g. 27AABCU9603R1ZM"}>
              {(p) => <Input {...p} value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} maxLength={15} autoCapitalize="characters" />}
            </Field>
          ) : show && errors.gst ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              {errors.gst}
            </p>
          ) : null}
          {askState ? (
            <Field label="Customer's state" required error={show ? errors.state : undefined} helper="A quotation needs it to work out the GST.">
              {(p) => <StateSelect field={p} value={stateCode} onChange={setStateCode} />}
            </Field>
          ) : null}
        </div>
      ) : null}

      {needs.includes("pending") ? (
        <Field label="Pending project details" required error={show ? errors.pending : undefined} helper="What is still needed from the customer, e.g. drawings, sample quantity, test standard">
          {(p) => <Textarea {...p} rows={3} value={pend} onChange={(e) => setPend(e.target.value)} maxLength={2000} />}
        </Field>
      ) : null}

      {needs.includes("confirmation") ? (
        <div className="flex flex-col gap-3 rounded-xl border p-3">
          <Field label="How did the customer confirm?" required error={show ? errors.kind : undefined}>
            {(p) => (
              <Select value={kind} onValueChange={setKind}>
                <SelectTrigger {...p} className="w-full">
                  <SelectValue placeholder="Choose one" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(CONFIRMATION_KINDS).map(([k, label]) => (
                    <SelectItem key={k} value={k}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          {isPo ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="PO number" required error={show ? errors.poNumber : undefined}>
                  {(p) => <Input {...p} value={poNumber} maxLength={60} onChange={(e) => setPoNumber(e.target.value)} />}
                </Field>
                <Field label="PO date" required error={show ? errors.poDate : undefined}>
                  {(p) => <Input {...p} type="date" value={poDate} max={todayInIndia()} onChange={(e) => setPoDate(e.target.value)} />}
                </Field>
              </div>
              <Field label="PO amount (Rs)" required error={show ? errors.poAmount : undefined} helper="As written on the PO. It is compared with the quotation; a difference is noted and does not stop you.">
                {(p) => <Input {...p} inputMode="decimal" value={poAmount} maxLength={30} onChange={(e) => setPoAmount(e.target.value)} />}
              </Field>
              {prefill?.uploadEnv ? (
                <div>
                  <p className="mb-1.5 text-base font-medium">
                    The PO <span className="text-sm font-normal text-muted-foreground">(optional)</span>
                  </p>
                  {poFile ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 wrap-anywhere">{poFile.name}</span>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setPoFile(null)}>
                        Remove
                      </Button>
                    </div>
                  ) : (
                    <FileDropzone env={prefill.uploadEnv} multiple={false} onUploaded={(f) => f[0] && setPoFile(f[0])} />
                  )}
                  <p className="mt-1 text-sm text-muted-foreground">The sales order starts with this PO, so nobody types it again.</p>
                </div>
              ) : null}
            </>
          ) : null}
          <Field label="Narration" required error={show ? errors.note : undefined} helper="e.g. sent by email by the purchase manager, 50% advance to follow">
            {(p) => <Textarea {...p} rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />}
          </Field>
        </div>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Save and move
        </Button>
      </DialogFooter>
    </form>
  );
}
