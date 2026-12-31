"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { FormDialog, fieldCls, useAct } from "@/components/projects/ui";
import { billProgrammeAction, billTrainingAction, recordProgrammeReceiptAction, recordTrainingReceiptAction, registerPersonAction, saveFacultyEvaluationAction, updateRegistrationAction } from "@/lib/actions/training";
import { INDIAN_STATES } from "@/lib/india";
import type { ActionResult } from "@/lib/actions/run-action";
import type { PersonView, ProgrammeView } from "@/lib/training-data";
import { RECEIPT_MODES, TRN_LIMIT } from "@/lib/training/rules";
import { money } from "./ui";

export function PersonDialog({ programmeId, r, fee, lump, onClose }: { programmeId: string; r: PersonView | null; fee: string; lump: boolean; onClose: () => void }) {
  const { pending, run } = useAct();
  const shownFee = Number(fee) ? String(Number(fee)) : "";
  const [v, setV] = useState({ name: r?.name ?? "", phone: r?.phone ?? "", email: r?.email ?? "", organisation: r?.organisation ?? "", designation: r?.designation ?? "", fee: shownFee, feeReason: "" });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const billed = !!r && (!!r.receipt || !!r.invoice);
  const newFee = v.fee.trim() !== shownFee;
  const submit = () => {
    const data = { ...v, fee: newFee ? v.fee : null };
    run<unknown>(() => (r ? updateRegistrationAction(r.id, data) : registerPersonAction(programmeId, data)), r ? "Saved" : "Registered", onClose);
  };
  const box = (k: "name" | "phone" | "email" | "organisation" | "designation", label: string, max: number, required?: boolean, type = "text") => (
    <Field label={label} required={required} optional={!required}>
      {(p) => <input {...p} type={type} value={v[k]} disabled={k === "name" && !!r?.certificateNo} onChange={(e) => set({ [k]: e.target.value })} maxLength={max} className={fieldCls} autoComplete="off" />}
    </Field>
  );
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={r ? "Change the registration" : "Register a person"} submitLabel={r ? "Save" : "Register"} pending={pending} onSubmit={submit}>
      {box("name", "Name, as printed on the certificate", TRN_LIMIT.name, true)}
      {box("phone", "Phone", TRN_LIMIT.phone, true, "tel")}
      {box("email", "Email", TRN_LIMIT.email, false, "email")}
      {box("organisation", "Organisation", TRN_LIMIT.short)}
      {box("designation", "Designation", TRN_LIMIT.short)}
      {lump ? null : <Field label="Fee (₹)" helper={billed ? "Already billed, so it cannot change." : "Change it only for this person."}>
        {(p) => <input {...p} inputMode="decimal" value={v.fee} disabled={billed} onChange={(e) => set({ fee: e.target.value })} className={fieldCls} autoComplete="off" />}
      </Field>}
      {newFee ? (
        <Field label="Why is the fee different?" required>
          {(p) => <input {...p} value={v.feeReason} onChange={(e) => set({ feeReason: e.target.value })} maxLength={500} className={fieldCls} autoComplete="off" />}
        </Field>
      ) : null}
    </FormDialog>
  );
}

export function FeedbackDialog({ name, given, questions, save, onClose }: { name: string; given: { answers: { question: string; score: number }[]; comment: string } | null; questions: string[]; save: (scores: number[], comment: string) => Promise<ActionResult<unknown>>; onClose: () => void }) {
  const { pending, run } = useAct();
  const asked = given?.answers.map((a) => a.question) ?? questions;
  const [scores, setScores] = useState<number[]>(given?.answers.map((a) => a.score) ?? asked.map(() => 0));
  const [comment, setComment] = useState(given?.comment ?? "");
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Feedback of ${name}`} description="1 is poor, 5 is very good." pending={pending} onSubmit={() => run(() => save(scores, comment), "Feedback saved", onClose)}>
      {asked.map((q, i) => (
        <fieldset key={q}>
          <legend className="mb-1.5 text-base font-medium wrap-anywhere">{q}</legend>
          <div className="flex gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <label key={n} className={`flex h-11 flex-1 cursor-pointer items-center justify-center rounded-xl border text-base font-medium has-focus-visible:ring-3 has-focus-visible:ring-ring/50 ${scores[i] === n ? "bg-primary text-primary-foreground" : "bg-card"}`}>
                <input type="radio" name={`q${i}`} className="sr-only" checked={scores[i] === n} onChange={() => setScores((s) => s.map((x, k) => (k === i ? n : x)))} />
                {n}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <Field label="Comment" optional>
        {(p) => <textarea {...p} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={TRN_LIMIT.text} rows={3} className="w-full rounded-xl border border-input bg-card px-3 py-2 text-base" />}
      </Field>
    </FormDialog>
  );
}

/** The money of one person, or (r null) the one sum of the whole programme. */
export function ReceiptDialog({ r, programmeId, fee, today, onClose }: { r: PersonView | null; programmeId: string; fee: string; today: string; onClose: () => void }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ from: "", amount: String(Number(r?.fee ?? fee)), receivedOn: today, mode: "", reference: "" });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={r ? `Payment of ${r.name}` : "Payment for the programme"} submitLabel="Record and make the receipt" pending={pending} onSubmit={() => run(() => (r ? recordTrainingReceiptAction(r.id, v) : recordProgrammeReceiptAction(programmeId, v)), "Receipt made", onClose)}>
      {r ? null : <Field label="Received from" required>{(p) => <input {...p} value={v.from} onChange={(e) => set({ from: e.target.value })} maxLength={160} className={fieldCls} autoComplete="off" />}</Field>}
      <Field label="Amount received (₹)" required>{(p) => <input {...p} inputMode="decimal" value={v.amount} onChange={(e) => set({ amount: e.target.value })} className={fieldCls} autoComplete="off" />}</Field>
      <Field label="Received on" required>{(p) => <input {...p} type="date" max={today} value={v.receivedOn} onChange={(e) => set({ receivedOn: e.target.value })} className={fieldCls} />}</Field>
      <Field label="How it came" required>
        {(p) => (
          <select {...p} value={v.mode} onChange={(e) => set({ mode: e.target.value })} className={fieldCls}>
            <option value="">Choose</option>
            {RECEIPT_MODES.map((m) => <option key={m}>{m}</option>)}
          </select>
        )}
      </Field>
      <Field label="Reference" optional helper="UPI or cheque number.">{(p) => <input {...p} value={v.reference} onChange={(e) => set({ reference: e.target.value })} maxLength={80} className={fieldCls} autoComplete="off" />}</Field>
    </FormDialog>
  );
}

export function BillDialog({ programmeId, people, companies, homeState, onClose }: { programmeId: string; people: PersonView[]; companies: { id: string; name: string }[]; homeState: string; onClose: () => void }) {
  const { pending, run } = useAct();
  const [ids, setIds] = useState<string[]>(people.length === 1 ? [people[0].id] : []);
  const [to, setTo] = useState<"company" | "person">("company");
  const [companyId, setCompanyId] = useState("");
  const [addr, setAddr] = useState({ address: "", city: "", stateCode: homeState, pincode: "" });
  const total = people.filter((r) => ids.includes(r.id)).reduce((s, r) => s + Number(r.fee), 0);
  const submit = () => run(() => billTrainingAction(programmeId, ids, to === "company" ? { companyId } : { person: addr }), "Draft invoice made. Accounts checks and raises it.", onClose);
  return (
    <FormDialog open wide onOpenChange={(o) => !o && onClose()} title="Start an invoice" description="A draft GST invoice is made in Invoicing. Accounts checks it and raises it." submitLabel="Make the draft invoice" pending={pending} onSubmit={submit}>
      <fieldset>
        <legend className="mb-1.5 text-base font-medium">For whom</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {people.map((r) => (
            <label key={r.id} className="flex min-h-11 items-center gap-3 rounded-xl border px-3 py-2 text-base">
              <input type="checkbox" className="size-5 shrink-0" checked={ids.includes(r.id)} onChange={(e) => setIds(e.target.checked ? [...ids, r.id] : ids.filter((x) => x !== r.id))} />
              <span className="min-w-0 wrap-anywhere">{r.name}{r.organisation ? `, ${r.organisation}` : ""} ({money(r.fee)})</span>
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Bill to" required>
        {(p) => (
          <select {...p} value={to} onChange={(e) => setTo(e.target.value as "company" | "person")} className={fieldCls}>
            <option value="company">A company</option>
            <option value="person">The participant</option>
          </select>
        )}
      </Field>
      {to === "company" ? (
        <Field label="Company" required helper="Not in the list? Add it in the CRM first, with its GST number.">
          {(p) => (
            <select {...p} value={companyId} onChange={(e) => setCompanyId(e.target.value)} className={fieldCls}>
              <option value="">Choose</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
        </Field>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Address" required className="sm:col-span-2">{(p) => <input {...p} value={addr.address} onChange={(e) => setAddr({ ...addr, address: e.target.value })} maxLength={200} className={fieldCls} autoComplete="off" />}</Field>
          <Field label="City" optional>{(p) => <input {...p} value={addr.city} onChange={(e) => setAddr({ ...addr, city: e.target.value })} maxLength={80} className={fieldCls} autoComplete="off" />}</Field>
          <Field label="PIN code" optional>{(p) => <input {...p} inputMode="numeric" value={addr.pincode} onChange={(e) => setAddr({ ...addr, pincode: e.target.value })} maxLength={6} className={fieldCls} autoComplete="off" />}</Field>
          <Field label="State" required>
            {(p) => (
              <select {...p} value={addr.stateCode} onChange={(e) => setAddr({ ...addr, stateCode: e.target.value })} className={fieldCls}>
                <option value="">Choose</option>
                {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
              </select>
            )}
          </Field>
        </div>
      )}
      <p className="text-base">Before GST: <strong>{money(total)}</strong></p>
    </FormDialog>
  );
}

/** One draft invoice for the whole programme. */
export function BillAllDialog({ programmeId, fee, companies, onClose }: { programmeId: string; fee: string; companies: { id: string; name: string }[]; onClose: () => void }) {
  const { pending, run } = useAct();
  const [companyId, setCompanyId] = useState("");
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title="Start an invoice" description="A draft invoice for the whole programme is made in Invoicing. Accounts checks it and raises it." submitLabel="Make the draft invoice" pending={pending} onSubmit={() => run(() => billProgrammeAction(programmeId, companyId), "Draft invoice made. Accounts checks and raises it.", onClose)}>
      <Field label="Company" required helper="Not in the list? Add it in the CRM first, with its GST number.">
        {(p) => (
          <select {...p} value={companyId} onChange={(e) => setCompanyId(e.target.value)} className={fieldCls}>
            <option value="">Choose</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
      </Field>
      <p className="text-base">Before GST: <strong>{money(fee)}</strong></p>
    </FormDialog>
  );
}

export function EvaluationDialog({ programmeId, trainer, onClose }: { programmeId: string; trainer: ProgrammeView["trainers"][number]; onClose: () => void }) {
  const { pending, run } = useAct();
  const [score, setScore] = useState(trainer.evaluation?.score ?? 0);
  const [remarks, setRemarks] = useState(trainer.evaluation?.remarks ?? "");
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Evaluate ${trainer.name}`} description="1 is poor, 5 is very good." pending={pending} onSubmit={() => run(() => saveFacultyEvaluationAction(programmeId, trainer.id, score, remarks), "Evaluation saved", onClose)}>
      <Field label="Mark" required>
        {(p) => (
          <select {...p} value={score} onChange={(e) => setScore(Number(e.target.value))} className={fieldCls}>
            <option value={0}>Choose</option>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        )}
      </Field>
      <Field label="Remarks" optional>{(p) => <textarea {...p} value={remarks} onChange={(e) => setRemarks(e.target.value)} maxLength={TRN_LIMIT.text} rows={3} className="w-full rounded-xl border border-input bg-card px-3 py-2 text-base" />}</Field>
    </FormDialog>
  );
}
