"use client";

import { Inbox, Link2, Loader2, MailPlus, Paperclip, PlugZap, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/empty-state";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { attachEmailAction } from "@/lib/actions/crm";
import type { InboxView as InboxData } from "@/lib/crm-m3-data";

type Email = InboxData["emails"][number];

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The enquiry mailbox: staff pick which emails become enquiries (or are attached to one). Not connected: says so plainly and shows demo emails. */
export function InboxView({ view }: { view: InboxData }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [attaching, setAttaching] = useState<Email | null>(null);
  const picked = view.emails.find((e) => e.id === open) ?? null;

  return (
    <div className="flex flex-col gap-4">
      {!view.connected ? (
        <div role="status" className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <PlugZap className="mt-0.5 size-5 shrink-0" aria-hidden />
          <div className="text-sm">
            <p className="text-base font-semibold">Outlook is not connected yet</p>
            <p>These are made-up demo emails, so you can see how it works. Once IT adds the mailbox details ({view.missing.join(", ")}) to the server settings, the real emails appear here.</p>
          </div>
        </div>
      ) : null}
      {view.error ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-destructive/50 bg-destructive/5 p-4 text-destructive">
          <p className="font-medium">{view.error}</p>
          <Button variant="outline" size="sm" onClick={() => router.refresh()}>
            <RefreshCw aria-hidden /> Try again
          </Button>
        </div>
      ) : null}

      {!view.emails.length && !view.error ? <EmptyState icon={Inbox} title="No emails" description="New emails to the enquiry mailbox will show here." /> : null}

      <ul className="flex flex-col divide-y rounded-2xl border bg-card">
        {view.emails.map((e) => {
          const isOpen = open === e.id;
          return (
            <li key={e.id} className="px-4 py-3">
              <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : e.id)} className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                  <p className="flex items-center gap-2 font-semibold">
                    <span className="truncate">{e.subject || "(no subject)"}</span>
                    {e.hasAttachments ? <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-label="Has attachments" /> : null}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {e.fromName ?? e.fromEmail ?? "Unknown sender"}
                    {e.fromName && e.fromEmail ? ` <${e.fromEmail}>` : ""} · {when(e.receivedAt)}
                  </p>
                  {!isOpen ? <p className="mt-0.5 line-clamp-1 text-sm text-muted-foreground">{e.preview}</p> : null}
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  {e.attachedTo ? (
                    <Link href={`/crm/enquiries/${e.attachedTo.leadId}`} className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-900 underline-offset-4 hover:underline">
                      Attached to {e.attachedTo.leadNo}
                    </Link>
                  ) : (
                    <>
                      <Button asChild size="sm">
                        <Link href={`/crm/enquiries/new?email=${encodeURIComponent(e.id)}`}>
                          <MailPlus aria-hidden /> Make enquiry
                        </Link>
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setAttaching(e)}>
                        <Link2 aria-hidden /> Attach to enquiry
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {isOpen && picked ? <pre className="mt-3 max-h-80 overflow-auto rounded-xl border bg-secondary/40 p-3 font-sans text-sm leading-relaxed whitespace-pre-wrap">{picked.body}</pre> : null}
              {isOpen && e.webLink ? (
                <a href={e.webLink} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm font-medium text-primary underline-offset-4 hover:underline">
                  Open in Outlook
                </a>
              ) : null}
            </li>
          );
        })}
      </ul>

      <AttachDialog email={attaching} enquiries={view.enquiries} onClose={() => setAttaching(null)} onDone={() => router.refresh()} />
    </div>
  );
}

function AttachDialog({ email, enquiries, onClose, onDone }: { email: Email | null; enquiries: InboxData["enquiries"]; onClose: () => void; onDone: () => void }) {
  return (
    <Dialog open={!!email} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">{email ? <AttachBody key={email.id} email={email} enquiries={enquiries} onClose={onClose} onDone={onDone} /> : null}</DialogContent>
    </Dialog>
  );
}

function AttachBody({ email, enquiries, onClose, onDone }: { email: Email; enquiries: InboxData["enquiries"]; onClose: () => void; onDone: () => void }) {
  const [leadId, setLeadId] = useState("");
  const [pending, start] = useTransition();
  return (
    <>
      <DialogHeader>
        <DialogTitle>Attach to an enquiry</DialogTitle>
        <DialogDescription>“{email.subject || "(no subject)"}” is saved on the enquiry you choose, with its text.</DialogDescription>
      </DialogHeader>
      <Select value={leadId} onValueChange={setLeadId}>
        <SelectTrigger aria-label="Enquiry" className="w-full">
          <SelectValue placeholder="Choose an enquiry" />
        </SelectTrigger>
        <SelectContent>
          {enquiries.map((l) => (
            <SelectItem key={l.id} value={l.id}>
              {l.leadNo} · {l.companyName} · {l.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={!leadId || pending}
          onClick={() =>
            start(async () => {
              const r = await attachEmailAction(leadId, email.id);
              if (!r.ok) return void toast.error(r.message);
              toast.success("Email attached");
              onDone();
              onClose();
            })
          }
        >
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Attach
        </Button>
      </DialogFooter>
    </>
  );
}
