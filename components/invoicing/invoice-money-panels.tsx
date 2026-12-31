"use client";

import { FileText, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAskReason } from "@/components/common/reason-dialog";
import { useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { addInvoiceFollowUpAction, queueInvoiceEmailAction, recordReceiptAction, removeReceiptAction, startNoteAction } from "@/lib/actions/invoicing";
import { formatDate } from "@/lib/format";
import type { InvoicePageData } from "@/lib/invoicing-docs-data";
import { FOLLOW_UP_METHODS, FOLLOW_UP_NOTE_MAX } from "@/lib/invoicing/follow-ups";
import { defaultMail, NOT_CONNECTED, OUTBOX_LIMIT } from "@/lib/invoicing/outbox";
import { RECEIPT_LIMIT, RECEIPT_MODES } from "@/lib/invoicing/receipts";
import { TDS_SECTIONS } from "@/lib/invoicing/tds";
import { TdsDetails } from "./tds-details";
import { KIND_TAG, Notice, StatusTag, rs, rupees } from "./doc-parts";

const linkCls = "font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";
const paiseToText = (p: number) => (p % 100 === 0 ? String(p / 100) : (p / 100).toFixed(2));

/** What was invoiced, adjusted by notes, received and what is left; the payments themselves; and the form for a new payment. */
export function PaymentsPanel({ data }: { data: InvoicePageData }) {
  const { d, can, today } = data;
  const f = d.figures;
  const router = useRouter();
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const left = f ? Math.max(0, f.balancePaise) : 0;
  const [form, setForm] = useState({ amount: left > 0 ? paiseToText(left) : "", tds: "", tdsSection: "", paidOn: today, mode: "BANK", reference: "", notes: "" });
  const set = (k: keyof typeof form, v: string) => setForm({ ...form, [k]: v });
  if (!f) return null;
  return (
    <Panel title="Payments received">
      {reasonDialog}
      <dl className="grid gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Invoice total" value={rupees(f.grandPaise)} />
        <Stat label="Debit notes" value={rupees(f.debitPaise)} />
        <Stat label="Credit notes" value={rupees(f.creditPaise)} />
        <Stat label="Received" value={rupees(f.receivedPaise)} />
        <Stat label="TDS" value={rupees(f.tdsPaise)} />
        <Stat label="Still to be paid" value={rupees(Math.max(0, f.balancePaise))} strong />
      </dl>
      {f.balancePaise < 0 ? <p className="mt-2 text-sm text-muted-foreground">The customer has paid {rupees(-f.balancePaise)} more than is now due (a credit note came after the payment). Put it right with Accounts.</p> : null}
      {d.doc.dueDate ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Due on {formatDate(d.doc.dueDate)} ({d.doc.creditDays} days after the invoice date).
        </p>
      ) : null}

      <h3 className="mt-4 text-sm font-semibold">Payments</h3>
      {d.payments.length ? (
        <div className="mt-1 overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="text-xs text-muted-foreground uppercase">
              <tr>
                <th className="py-2 pr-2">Received on</th>
                <th className="py-2 pr-2 text-right">Amount</th>
                <th className="py-2 pr-2 text-right">TDS</th>
                <th className="py-2 pr-2">How</th>
                <th className="py-2 pr-2">Reference</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {d.payments.map((p) => (
                <tr key={p.id} className="align-top">
                  <td className="py-2 pr-2 whitespace-nowrap">{formatDate(p.paidOn)}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{rs(p.amount)}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{Number(p.tdsAmount) ? (
                      <>
                        {rs(p.tdsAmount)}
                        <TdsDetails p={{ id: p.id, section: p.tdsSection, certificate: p.tdsCertificate }} mayChange={can.payment} />
                      </>
                    ) : null}
                  </td>
                  <td className="py-2 pr-2">{RECEIPT_MODES[p.mode as keyof typeof RECEIPT_MODES] ?? p.mode}</td>
                  <td className="py-2 pr-2 wrap-anywhere">
                    {p.reference}
                    {p.notes ? <span className="block text-xs text-muted-foreground">{p.notes}</span> : null}
                  </td>
                  <td className="py-2 text-right whitespace-nowrap">
                    {data.receipts ? (
                      <a href={`/invoicing/invoices/${d.doc.id}/receipts/${p.id}/pdf`} target="_blank" rel="noreferrer" className={cn(linkCls, "mr-2 inline-flex items-center gap-1 text-sm")}>
                        <FileText className="size-4" aria-hidden /> Receipt
                      </a>
                    ) : null}
                    {can.payment ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={async () => {
                          const why = await askReason({ title: "Remove this payment", description: "Use this only for a payment that was entered wrongly. The reason and what it was stay in the History of the invoice.", confirmLabel: "Remove the payment" });
                          if (why) run(() => removeReceiptAction(p.id, why), "The payment was removed.");
                        }}
                      >
                        <Trash2 aria-hidden /> Remove
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">No payment has been recorded yet.</p>
      )}

      {d.voids.length ? (
        <>
          <h3 className="mt-4 text-sm font-semibold">Payments taken out as wrong</h3>
          <p className="text-xs text-muted-foreground">Kept for the record. They are not counted in what was received, in what is still to be paid or in the ageing.</p>
          <ul className="mt-1 flex flex-col gap-2 text-sm">
            {d.voids.map((v) => (
              <li key={v.id} className="min-w-0 rounded-lg border border-dashed px-3 py-2 wrap-anywhere">
                <span className="font-medium tabular-nums">{rs(v.amount)}</span>
                {Number(v.tdsAmount) ? <> and TDS <span className="tabular-nums">{rs(v.tdsAmount)}</span></> : null} received on {formatDate(v.paidOn)} by {RECEIPT_MODES[v.mode as keyof typeof RECEIPT_MODES] ?? v.mode}
                {v.reference ? `, ref. ${v.reference}` : ""}
                <span className="block text-xs text-muted-foreground">
                  Taken out by {v.by ?? "someone"} on {formatDate(v.voidedAt)}. Reason: {v.reason}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {can.payment && left > 0 ? (
        <form
          className="mt-4 flex flex-col gap-3 rounded-xl border bg-muted/30 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => recordReceiptAction(d.doc.id, form),
              "The payment is recorded.",
              () => {
                setForm({ ...form, amount: "", tds: "", tdsSection: "", reference: "", notes: "" });
                router.refresh();
              },
            );
          }}
        >
          <h3 className="text-sm font-semibold">Record a payment</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <Labelled label="Amount received (₹)" hint={`Up to ${rupees(left)} is left.`}>
              <Input value={form.amount} inputMode="decimal" onChange={(e) => set("amount", e.target.value)} maxLength={20} />
            </Labelled>
            <Labelled label="TDS deducted by the customer (₹)" hint="Leave empty if none. It counts towards settling the invoice.">
              <Input value={form.tds} inputMode="decimal" onChange={(e) => set("tds", e.target.value)} maxLength={20} />
            </Labelled>
            {form.tds.trim() ? (
              <Labelled label="TDS section" hint="The certificate number can be added when it arrives.">
                <select className={selectCls} value={form.tdsSection} onChange={(e) => set("tdsSection", e.target.value)}>
                  <option value="">Choose</option>
                  {Object.entries(TDS_SECTIONS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Labelled>
            ) : null}
            <Labelled label="Received on">
              <Input type="date" value={form.paidOn} max={today} onChange={(e) => set("paidOn", e.target.value)} />
            </Labelled>
            <Labelled label="How was it paid">
              <select className={selectCls} value={form.mode} onChange={(e) => set("mode", e.target.value)}>
                {Object.entries(RECEIPT_MODES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Labelled>
            <Labelled label="Reference" hint="UTR, cheque number or UPI reference.">
              <Input value={form.reference} maxLength={RECEIPT_LIMIT.reference} onChange={(e) => set("reference", e.target.value)} />
            </Labelled>
            <Labelled label="Note">
              <Input value={form.notes} maxLength={RECEIPT_LIMIT.notes} onChange={(e) => set("notes", e.target.value)} />
            </Labelled>
          </div>
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save the payment"}
            </Button>
          </div>
        </form>
      ) : null}
      <FollowUps data={data} />
    </Panel>
  );
}

/** Notes about following up the payment: who was spoken to, what was promised, when to ask again. Kept in the follow-ups of the invoice. */
function FollowUps({ data }: { data: InvoicePageData }) {
  const { d, can, today } = data;
  const router = useRouter();
  const { pending, run } = useAct();
  const [f, setF] = useState({ method: "CALL", note: "", promisedDate: "", nextFollowUpDate: "" });
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  if (!d.followUps.length && !can.payment) return null;
  return (
    <>
      <h3 className="mt-6 text-sm font-semibold">Follow-ups</h3>
      {d.followUps.length ? (
        <ul className="mt-1 flex flex-col gap-2 text-sm">
          {d.followUps.map((u) => (
            <li key={u.id} className="min-w-0 rounded-lg border px-3 py-2 wrap-anywhere">
              <span className="font-medium">{FOLLOW_UP_METHODS[u.method as keyof typeof FOLLOW_UP_METHODS] ?? u.method}</span> on {formatDate(u.createdAt)}: {u.note}
              {u.promisedDate || u.nextFollowUpDate ? (
                <span className="block text-xs text-muted-foreground">
                  {u.promisedDate ? `Promised for ${formatDate(u.promisedDate)}. ` : ""}
                  {u.nextFollowUpDate ? `Ask again on ${formatDate(u.nextFollowUpDate)}.` : ""}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">No follow-up has been noted yet.</p>
      )}
      {can.payment ? (
        <form
          className="mt-3 flex flex-col gap-3 rounded-xl border bg-muted/30 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => addInvoiceFollowUpAction(d.doc.id, f),
              "The follow-up is noted.",
              () => {
                setF({ method: f.method, note: "", promisedDate: "", nextFollowUpDate: "" });
                router.refresh();
              },
            );
          }}
        >
          <h4 className="text-sm font-semibold">Note a follow-up</h4>
          <div className="grid gap-3 sm:grid-cols-3">
            <Labelled label="How">
              <select className={selectCls} value={f.method} onChange={(e) => set("method", e.target.value)}>
                {Object.entries(FOLLOW_UP_METHODS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Labelled>
            <Labelled label="Promised to pay on" hint="Leave empty if no date was given.">
              <Input type="date" value={f.promisedDate} onChange={(e) => set("promisedDate", e.target.value)} />
            </Labelled>
            <Labelled label="Ask again on">
              <Input type="date" value={f.nextFollowUpDate} min={today} onChange={(e) => set("nextFollowUpDate", e.target.value)} />
            </Labelled>
          </div>
          <Labelled label="What was said">
            <textarea className={textareaCls} rows={2} maxLength={FOLLOW_UP_NOTE_MAX} value={f.note} onChange={(e) => set("note", e.target.value)} />
          </Labelled>
          <div>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save the note"}
            </Button>
          </div>
        </form>
      ) : null}
    </>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="min-w-0 rounded-xl border bg-card p-2.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={strong ? "text-base font-semibold tabular-nums" : "tabular-nums"}>{value}</dd>
    </div>
  );
}

/** The credit and debit notes made on a raised tax invoice, and the buttons to start one. */
export function NotesPanel({ data }: { data: InvoicePageData }) {
  const { d, can } = data;
  const router = useRouter();
  const { pending, run } = useAct();
  if (!d.notes.length && !can.note) return null;
  return (
    <Panel title="Credit and debit notes">
      {d.notes.length ? (
        <ul className="flex flex-col gap-1.5 text-sm">
          {d.notes.map((n) => (
            <li key={n.id} className="flex flex-wrap items-center gap-2">
              <Link href={`/invoicing/invoices/${n.id}`} className={linkCls}>
                {n.number ?? `Draft ${KIND_TAG[n.kind]?.toLowerCase()}`}
              </Link>
              <span className="text-muted-foreground">{KIND_TAG[n.kind]}</span>
              <span className="tabular-nums">{rs(n.grandTotal)}</span>
              <StatusTag status={n.status} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No credit or debit note has been made on this invoice.</p>
      )}
      {can.note ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {(["CREDIT", "DEBIT"] as const).map((k) => (
            <Button key={k} type="button" variant="outline" size="sm" disabled={pending} onClick={() => run(() => startNoteAction(d.doc.id, k), undefined, (r) => router.push(`/invoicing/invoices/${r.id}`))}>
              Make a {k === "CREDIT" ? "credit" : "debit"} note
            </Button>
          ))}
        </div>
      ) : null}
      {can.note ? <p className="mt-2 text-xs text-muted-foreground">A credit note lowers what the customer owes (a return, a lower rate). A debit note raises it. A raised note cannot be cancelled: it is put right with a note the other way.</p> : null}
    </Panel>
  );
}

/** The email for a raised document: it goes to the outbox with a preview. Nothing is sent from ERPOne. */
export function EmailPanel({ data }: { data: InvoicePageData }) {
  const { d, can, mail } = data;
  const { pending, run } = useAct();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [to, setTo] = useState(d.recipient);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  if (!mail) return null;
  const textFor = (ids: string[]) => defaultMail({ ...mail, reports: d.reports.filter((r) => ids.includes(r.id)).map((r) => r.number) });
  const toggle = (id: string) => {
    const next = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id];
    setPicked(next);
    const t = textFor(next);
    setSubject(t.subject);
    setBody(t.body);
  };
  const start = () => {
    const t = textFor([]);
    setSubject(t.subject);
    setBody(t.body);
    setTo(d.recipient);
    setPicked([]);
    setOpen(true);
  };
  const waiting = d.outbox.filter((o) => o.status === "WAITING").length;
  return (
    <Panel title="Email to the customer" action={can.mail && !open ? <Button type="button" variant="outline" size="sm" onClick={start}>Make the email</Button> : undefined}>
      <Notice tone="info">{NOT_CONNECTED}</Notice>
      {d.outbox.length ? (
        <p className="mt-2 text-sm">
          {waiting ? `${waiting} ${waiting === 1 ? "message is" : "messages are"} waiting in the ` : "Earlier messages are in the "}
          <Link href="/invoicing/outbox" className={linkCls}>
            outbox
          </Link>
          .
        </p>
      ) : null}
      {open ? (
        <form
          className="mt-3 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => queueInvoiceEmailAction(d.doc.id, { toEmail: to, subject, body }, picked), "The email is in the outbox.", () => setOpen(false));
          }}
        >
          <Labelled label="To" hint={d.recipient ? "Taken from the customer's contacts." : "No email address is on record for this customer."}>
            <Input type="email" value={to} maxLength={OUTBOX_LIMIT.email} onChange={(e) => setTo(e.target.value)} />
          </Labelled>
          {d.reports.length ? (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1 text-sm font-medium">Send these issued test reports too</legend>
              {d.reports.map((r) => (
                <label key={r.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} /> Test report {r.number}
                </label>
              ))}
            </fieldset>
          ) : null}
          <Labelled label="Subject">
            <Input value={subject} maxLength={OUTBOX_LIMIT.subject} onChange={(e) => setSubject(e.target.value)} />
          </Labelled>
          <Labelled label="Message">
            <textarea className={textareaCls} rows={9} maxLength={OUTBOX_LIMIT.body} value={body} onChange={(e) => setBody(e.target.value)} />
          </Labelled>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Put it in the outbox"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Close
            </Button>
          </div>
        </form>
      ) : null}
    </Panel>
  );
}
