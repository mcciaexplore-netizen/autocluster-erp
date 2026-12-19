"use client";

import { Eye, Handshake, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { AcdriSheet } from "@/components/quotations/acdri-sheet";
import { Chip, Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { addNegotiationAction } from "@/lib/actions/quotes-acdri";
import { formatDate } from "@/lib/format";
import type { SheetModel } from "@/lib/quotes/sheet";

/** The versions of a quotation: Original, R1, R2 ... and supplementary ones; each opens as the sheet that was issued. */
export function RevisionList({ items }: { items: { id: string; kind: string; label: string; status: string; reason: string; createdAt: string; by: string; emailSubject: string | null; emailFile: { id: string; name: string } | null; poFile: { id: string; name: string } | null; sheet: SheetModel }[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const shown = items.find((i) => i.id === openId);
  return (
    <Panel title="Versions">
      <ol className="divide-y rounded-lg border">
        {items.map((r) => (
          <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5">
            <div className="min-w-0">
              <p className="font-medium">
                {r.label} <Chip status={r.status} label={r.status === "TO_ASK" ? "Approval not asked yet" : undefined} />
              </p>
              <p className="text-sm text-muted-foreground">
                {formatDate(r.createdAt.slice(0, 10))}
                {r.by ? ` · ${r.by}` : ""}
              </p>
              <p className="text-sm">Reason: {r.reason}</p>
              {r.emailSubject ? <p className="text-sm text-muted-foreground">Customer email: {r.emailSubject}</p> : null}
              {r.emailFile ? (
                <p className="text-sm">
                  Customer&apos;s email:{" "}
                  <a className="text-primary underline" href={`/api/files/${r.emailFile.id}`} target="_blank" rel="noreferrer">
                    {r.emailFile.name}
                  </a>
                </p>
              ) : null}
              {r.poFile ? (
                <p className="text-sm">
                  Revised PO:{" "}
                  <a className="text-primary underline" href={`/api/files/${r.poFile.id}`} target="_blank" rel="noreferrer">
                    {r.poFile.name}
                  </a>
                </p>
              ) : null}
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => setOpenId(r.id)}>
              <Eye aria-hidden /> View
            </Button>
          </li>
        ))}
      </ol>
      <Dialog open={!!shown} onOpenChange={(o) => !o && setOpenId(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{shown?.label}</DialogTitle>
            <DialogDescription>The quotation as it was issued in this version.</DialogDescription>
          </DialogHeader>
          {shown ? <AcdriSheet sheet={shown.sheet} /> : null}
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

/** Negotiation rounds (stage 10): the date, what was said, and the customer's email if there is one. */
export function NegotiationPanel({
  quotationId,
  rounds,
  emails,
  canAdd,
  today,
}: {
  quotationId: string;
  rounds: { id: string; roundNo: number; heldOn: string; note: string; emailSubject: string | null; by: string }[];
  emails: { id: string; subject: string }[];
  canAdd: boolean;
  today: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [heldOn, setHeldOn] = useState(today);
  const [note, setNote] = useState("");
  const [emailId, setEmailId] = useState("");
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      const r = await addNegotiationAction(quotationId, { heldOn, note, emailId: emailId || null });
      if (!r.ok) return void toast.error(r.message);
      toast.success("Negotiation round noted.");
      setOpen(false);
      setNote("");
      setEmailId("");
      router.refresh();
    });
  return (
    <Panel
      title="Negotiation"
      icon={Handshake}
      action={
        canAdd ? (
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
            <Plus aria-hidden /> Add a round
          </Button>
        ) : null
      }
    >
      {rounds.length === 0 ? (
        <p className="text-sm text-muted-foreground">No negotiation has been noted yet.</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {rounds.map((n) => (
            <li key={n.id} className="rounded-lg border p-3">
              <p className="text-sm text-muted-foreground">
                Round {n.roundNo} · {formatDate(n.heldOn)}
                {n.by ? ` · ${n.by}` : ""}
              </p>
              <p className="whitespace-pre-line">{n.note}</p>
              {n.emailSubject ? <p className="mt-1 text-sm text-muted-foreground">Customer email: {n.emailSubject}</p> : null}
            </li>
          ))}
        </ol>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add a negotiation round</DialogTitle>
            <DialogDescription>What the customer asked for and what was answered. If they wrote an email about it, attach it.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <Labelled label="Date">
              <Input type="date" value={heldOn} onChange={(e) => setHeldOn(e.target.value)} />
            </Labelled>
            <Labelled label="What was discussed">
              <textarea className={textareaCls} rows={4} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
            </Labelled>
            {emails.length ? (
              <Labelled label="Customer's email (optional)">
                <select className={selectCls} value={emailId} onChange={(e) => setEmailId(e.target.value)} aria-label="Customer email">
                  <option value="">None</option>
                  {emails.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.subject}
                    </option>
                  ))}
                </select>
              </Labelled>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={save} disabled={pending || note.trim().length < 3}>
              Save the round
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

/** The approval requests of this quotation, with a link to My approvals. */
export function ApprovalPanel({ flows }: { flows: { id: string; status: string; stage: string; summary: string; requestedAt: string }[] }) {
  if (flows.length === 0) return null;
  return (
    <Panel title="Approvals">
      <ul className="divide-y rounded-lg border">
        {flows.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
            <span className="min-w-0 flex-1">
              {f.summary}
              <span className="block text-sm text-muted-foreground">Asked {formatDate(f.requestedAt.slice(0, 10))}</span>
            </span>
            <Chip status={f.status} label={f.status === "WAITING" ? `Waiting for ${f.stage === "FINAL" ? "the final" : "the first"} approval` : undefined} />
            <Button asChild variant="ghost" size="sm">
              <Link href={`/my-approvals?request=${f.id}`}>Open</Link>
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
