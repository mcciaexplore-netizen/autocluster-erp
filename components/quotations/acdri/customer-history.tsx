"use client";

import { Flag, History, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useAskReason } from "@/components/common/reason-dialog";
import { Chip, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { addCompanyIssueAction, escalateCompanyAction } from "@/lib/actions/quotes-acdri";
import { customerHistoryAction } from "@/lib/actions/customer-history";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import type { CustomerHistory } from "@/lib/quotes-data";

/**
 * The customer history pop-up on a quotation: the earlier quotations, what was said in negotiation, past issues, and the red flag.
 * Anyone who sees quotations can read it; "Ask to mark as suspicious" starts approval table row 23 (HOD, then AGM, then MD).
 */
export function CustomerHistoryButton({ companyId, companyName, canNote = true }: { companyId: string; companyName: string; canNote?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<CustomerHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const [reasonDialog, askReason] = useAskReason();

  const load = () =>
    start(async () => {
      const r = await customerHistoryAction(companyId);
      if (r.ok) {
        setData(r.history);
        setError(null);
      } else setError(r.message);
    });
  const show = () => {
    setOpen(true);
    setData(null);
    load();
  };
  const escalate = () =>
    start(async () => {
      const reason = await askReason({
        title: `Ask to mark ${companyName} as suspicious`,
        description: "The head of department, then the AGM, then the MD are asked. If it is approved, a red flag shows on the company and on its quotations.",
        confirmLabel: "Send for approval",
      });
      if (!reason) return;
      const r = await escalateCompanyAction(companyId, reason);
      if (!r.ok) return void toast.error(r.message);
      toast.success("Sent for approval. You can follow it in My approvals.");
      load();
      router.refresh();
    });
  const addNote = () =>
    start(async () => {
      const r = await addCompanyIssueAction(companyId, note);
      if (!r.ok) return void toast.error(r.message);
      setNote("");
      toast.success("Issue noted.");
      load();
    });

  return (
    <>
      {reasonDialog}
      <Button type="button" variant="outline" size="sm" onClick={show}>
        <History aria-hidden /> Customer history
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Customer history: {companyName}</DialogTitle>
            <DialogDescription>Payments due, earlier quotations, what was said in negotiation, and problems noted before.</DialogDescription>
          </DialogHeader>
          {error ? <p className="text-sm text-destructive">{error}</p> : !data ? <p className="text-sm text-muted-foreground">Loading…</p> : (
            <div className="flex flex-col gap-5">
              {data.company.redFlag ? (
                <p role="alert" className="flex gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">
                  <Flag className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>
                    <strong>Red flag.</strong> {data.company.redFlagReason ?? "Marked as a suspicious customer."}
                  </span>
                </p>
              ) : data.escalation ? (
                <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Asked to mark this customer as suspicious: waiting for approval.</p>
              ) : data.mayEscalate ? (
                <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
                  <p className="text-sm text-muted-foreground">Something looks wrong with this customer?</p>
                  <Button type="button" variant="outline" size="sm" onClick={escalate} disabled={pending}>
                    <Flag aria-hidden /> Ask to mark as suspicious
                  </Button>
                </div>
              ) : (
                <p className="rounded-lg border p-3 text-sm text-muted-foreground">
                  Something looks wrong with this customer? Note the problem below and tell the head of the department: only they ask for a customer to be marked as suspicious.
                </p>
              )}

              {data.payments ? (
                <section>
                  <h3 className="mb-1 font-semibold text-primary">Payments due</h3>
                  {data.payments === "OFF" ? (
                    <p className="text-sm text-muted-foreground">Not shown: Invoicing is switched off.</p>
                  ) : (
                    <dl className="grid gap-3 rounded-lg border p-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <dt className="text-muted-foreground">Amount due</dt>
                        <dd className={data.payments.duePaise > 0 ? "font-semibold tabular-nums text-destructive" : "font-semibold tabular-nums"}>{formatINR(data.payments.duePaise)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Total billed</dt>
                        <dd className="font-semibold tabular-nums">{formatINR(data.payments.billedPaise)}</dd>
                      </div>
                      {data.payments.tdsPaise > 0 ? (
                        <div>
                          <dt className="text-muted-foreground">TDS deducted</dt>
                          <dd className="font-semibold tabular-nums">{formatINR(data.payments.tdsPaise)}</dd>
                        </div>
                      ) : null}
                      <div>
                        <dt className="text-muted-foreground">Quotations made</dt>
                        <dd className="font-semibold tabular-nums">{data.payments.quotations}</dd>
                      </div>
                    </dl>
                  )}
                </section>
              ) : null}

              <section>
                <h3 className="mb-1 font-semibold text-primary">Earlier quotations</h3>
                {data.quotations.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No quotation has been made for this customer yet.</p>
                ) : (
                  <ul className="divide-y rounded-lg border">
                    {data.quotations.map((q) => (
                      <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <Link href={`/quotations/${q.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                          {q.quoteNo}
                          {q.revLabel && q.revLabel !== "Original" ? ` (${q.revLabel})` : ""}
                        </Link>
                        <span className="text-sm text-muted-foreground">{formatDate(q.date)}</span>
                        <span className="tabular-nums">{formatINR(q.totalPaise)}</span>
                        {q.cancelled ? <Chip status="CANCELLED" /> : <Chip status={q.status} />}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section>
                <h3 className="mb-1 font-semibold text-primary">Negotiation notes</h3>
                {data.negotiations.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nothing noted yet.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {data.negotiations.map((n, i) => (
                      <li key={i} className="rounded-lg border p-3 text-sm">
                        <p className="text-xs text-muted-foreground">
                          {n.quoteNo} · round {n.roundNo} · {formatDate(n.heldOn)}
                        </p>
                        <p className="whitespace-pre-line">{n.note}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section>
                <h3 className="mb-1 font-semibold text-primary">Past issues</h3>
                {data.issues.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No issue has been noted.</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {data.issues.map((i) => (
                      <li key={i.id} className="rounded-lg border p-3 text-sm">
                        <p className="text-xs text-muted-foreground">
                          {formatDate(i.at)}
                          {i.by ? ` · ${i.by}` : ""}
                        </p>
                        <p className="whitespace-pre-line">{i.note}</p>
                      </li>
                    ))}
                  </ul>
                )}
                {canNote ? (
                  <div className="mt-3 flex flex-col gap-2">
                    <textarea className={textareaCls} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note a problem with this customer (a late payment, a dispute...)" maxLength={1500} aria-label="Note an issue" />
                    <div>
                      <Button type="button" size="sm" variant="outline" onClick={addNote} disabled={pending || note.trim().length < 3}>
                        {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Add the note
                      </Button>
                    </div>
                  </div>
                ) : null}
              </section>

            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
