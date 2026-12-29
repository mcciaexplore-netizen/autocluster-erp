"use client";

import { Download, Eye, Mail, Send } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Chip } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { sendOutboxAction } from "@/lib/actions/trf";
import { formatDate } from "@/lib/format";
import { NOT_CONNECTED_NOTE } from "@/lib/quotes/mail";
import type { OutboxRow } from "@/lib/quotes-data";

/** The emails that carry Test Request Forms. While email is not connected they wait here: preview, download the Word file, send it yourself. */
export function OutboxView({ rows, connected }: { rows: OutboxRow[]; connected: boolean }) {
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const shown = rows.find((r) => r.id === openId);
  const send = (id: string) =>
    start(async () => {
      const r = await sendOutboxAction(id);
      if (!r.ok) return void toast.error(r.message);
      toast.success("Sent.");
      setOpenId(null);
      router.refresh();
    });
  return (
    <div className="flex flex-col gap-5">
      {!connected ? (
        <p role="status" className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900">
          <Mail className="mt-0.5 size-5 shrink-0" aria-hidden />
          <span>
            <strong>Email is not connected.</strong> {NOT_CONNECTED_NOTE}
          </span>
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p className="rounded-2xl border bg-card p-8 text-center text-muted-foreground">No Test Request Form has been made yet. One is made when an enquiry moves to the “Test Request Form” step.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4 wrap-anywhere">
              <div className="min-w-0">
                <p className="font-medium">{r.subject}</p>
                <p className="text-sm text-muted-foreground">
                  To {r.toEmail || "no email address yet"} ·{" "}
                  <Link href={`/crm/enquiries/${r.leadId}`} className="text-primary hover:underline">
                    {r.leadNo}
                  </Link>{" "}
                  · {r.company} · made {formatDate(r.createdAt)}
                </p>
                {r.error ? <p className="text-sm text-destructive">{r.error}</p> : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Chip status={r.status === "WAITING" ? "WAITING" : r.status} label={r.status === "WAITING" ? "Waiting to be sent" : undefined} />
                <Button type="button" variant="outline" size="sm" onClick={() => setOpenId(r.id)}>
                  <Eye aria-hidden /> Preview
                </Button>
                <Button asChild variant="outline" size="sm">
                  <a href={`/api/trf/${r.trfId}/docx`} download>
                    <Download aria-hidden /> Word file
                  </a>
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!shown} onOpenChange={(o) => !o && setOpenId(null)}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Email preview</DialogTitle>
            <DialogDescription>This is what the customer receives, with the Test Request Form attached as a Word file.</DialogDescription>
          </DialogHeader>
          {shown ? (
            <div className="flex flex-col gap-2 text-base wrap-anywhere">
              <p>
                <span className="text-muted-foreground">To: </span>
                {shown.toEmail || "no email address yet"}
              </p>
              <p>
                <span className="text-muted-foreground">Subject: </span>
                {shown.subject}
              </p>
              <pre className="whitespace-pre-wrap rounded-lg border bg-secondary/40 p-3 font-sans text-sm wrap-anywhere">{shown.body}</pre>
            </div>
          ) : null}
          <DialogFooter>
            {shown ? (
              <Button asChild variant="outline">
                <a href={`/api/trf/${shown.trfId}/docx`} download>
                  <Download aria-hidden /> Download the Word file
                </a>
              </Button>
            ) : null}
            {connected && shown && shown.status !== "SENT" ? (
              <Button type="button" onClick={() => send(shown.id)} disabled={pending}>
                <Send aria-hidden /> Send now
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
