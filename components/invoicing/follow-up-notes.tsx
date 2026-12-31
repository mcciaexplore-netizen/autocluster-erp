"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAct } from "@/components/projects/ui";
import { Labelled, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addInvoiceFollowUpAction } from "@/lib/actions/invoicing";
import { formatDate } from "@/lib/format";
import { FOLLOW_UP_METHODS, FOLLOW_UP_NOTE_MAX } from "@/lib/invoicing/follow-ups";

interface Note {
  id: string;
  /** Shown when the list covers several invoices. */
  number?: string;
  method: string;
  note: string;
  promisedDate: string | null;
  nextFollowUpDate: string | null;
  createdAt: Date;
}

/** The follow-up notes of one invoice, or of all of a customer's invoices. */
export function FollowUpNotes({ notes }: { notes: Note[] }) {
  if (!notes.length) return <p className="mt-1 text-sm text-muted-foreground">No follow-up has been noted yet.</p>;
  return (
    <ul className="mt-1 flex flex-col gap-2 text-sm">
      {notes.map((u) => (
        <li key={u.id} className="min-w-0 rounded-lg border px-3 py-2 wrap-anywhere">
          <span className="font-medium">{FOLLOW_UP_METHODS[u.method as keyof typeof FOLLOW_UP_METHODS] ?? u.method}</span> on {formatDate(u.createdAt)}
          {u.number ? ` (invoice ${u.number})` : ""}: {u.note}
          {u.promisedDate || u.nextFollowUpDate ? (
            <span className="block text-xs text-muted-foreground">
              {u.promisedDate ? `Promised for ${formatDate(u.promisedDate)}. ` : ""}
              {u.nextFollowUpDate ? `Ask again on ${formatDate(u.nextFollowUpDate)}.` : ""}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Notes a follow-up; with several invoices it asks which one it was about. */
export function FollowUpForm({ invoices, today }: { invoices: { docId: string; number: string }[]; today: string }) {
  const router = useRouter();
  const { pending, run } = useAct();
  const [docId, setDocId] = useState(invoices[0]?.docId ?? "");
  const [f, setF] = useState({ method: "CALL", note: "", promisedDate: "", nextFollowUpDate: "" });
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  return (
    <form
      className="mt-3 flex flex-col gap-3 rounded-xl border bg-muted/30 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => addInvoiceFollowUpAction(docId, f),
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
        {invoices.length > 1 ? (
          <Labelled label="Invoice" className="sm:col-span-3">
            <select className={selectCls} value={docId} onChange={(e) => setDocId(e.target.value)}>
              {invoices.map((i) => (
                <option key={i.docId} value={i.docId}>
                  {i.number}
                </option>
              ))}
            </select>
          </Labelled>
        ) : null}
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
  );
}
