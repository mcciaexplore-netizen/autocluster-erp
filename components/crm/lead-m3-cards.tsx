"use client";

import { AlertTriangle, ArrowDownToLine, ClipboardCheck, Download, FileText, FolderKanban, Mail, Paperclip, Plus, ScrollText, ShieldCheck, Trash2, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Can, useCan } from "@/components/auth/permissions-provider";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAskReason } from "@/components/common/reason-dialog";
import { Button } from "@/components/ui/button";
import { attachFilesToLeadAction, removeEmailAction, removeLeadFileAction, settlePoQueryAction } from "@/lib/actions/crm";
import { buildTrfAction, markTrfAction } from "@/lib/actions/trf";
import { openFeasibilityAction } from "@/lib/actions/lab-feasibility";
import { moveBackInHouseAction, moveToOutsourceAction } from "@/lib/actions/crm-outsource";
import { selectCls, textareaCls } from "@/components/quotations/ui";
import { OTHER_REASON } from "@/lib/lab/feasibility-reason";
import { openProjectAction } from "@/lib/actions/projects";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { LeadDetail } from "@/lib/crm-data";
import { CONFIRMATION_KINDS, type ConfirmationKind } from "@/lib/crm/stage-asks";
import { isOtherName, NDA_KINDS, NDA_STATUSES } from "@/lib/crm/companies";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { todayInIndia } from "@/lib/tickets";
import { formatFileSize, type UploadedFile } from "@/lib/files";
import { NdaDialog, type Nda } from "./companies/company-dialogs";

type M3 = LeadDetail["m3"];

const stamp = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

function Card({ title, icon: Icon, action, children }: { title: string; icon: React.ComponentType<{ className?: string }>; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold text-primary">
          <Icon className="size-4" aria-hidden /> {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A warning when a discount-giving customer type (MSME, MCCIA member) has no valid certificate. Shown above everything else. */
export function CertificateNotice({ m3 }: { m3: M3 }) {
  if (!m3.certificateAlerts.length) return null;
  return (
    <div role="status" className="flex flex-col gap-1 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <p className="flex items-center gap-2 font-semibold">
        <AlertTriangle className="size-4 shrink-0" aria-hidden /> Certificate needs attention
      </p>
      <ul className="list-disc pl-6">
        {m3.certificateAlerts.map((a) => (
          <li key={a.kind}>{a.message}</li>
        ))}
      </ul>
      {m3.companyId ? (
        <Link href={`/crm/companies/${m3.companyId}`} className="font-medium text-primary underline-offset-4 hover:underline">
          Open the company to add or renew it
        </Link>
      ) : null}
    </div>
  );
}

/** Date, customer types, the items asked for, and what was filled in at the Contacted and confirmation steps. */
export function EnquiryFacts({ leadId, m3, sourceName }: { leadId: string; m3: M3; sourceName: string }) {
  const kind = m3.confirmation ? CONFIRMATION_KINDS[m3.confirmation.kind as ConfirmationKind] : null;
  const hasAny = m3.enquiryDate || m3.customerTypes.length || m3.items.length || m3.pendingDetails || m3.confirmation || m3.gst?.registered != null;
  if (!hasAny) return null;
  return (
    <Card title="Enquiry" icon={ScrollText}>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm wrap-anywhere">
        {m3.enquiryDate ? (
          <>
            <dt className="text-muted-foreground">Enquiry date</dt>
            <dd>{formatDate(m3.enquiryDate)}</dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">Source</dt>
        <dd>
          {sourceName}
          {m3.sourceOtherReason ? <span className="text-muted-foreground"> · {m3.sourceOtherReason}</span> : null}
        </dd>
        {m3.customerTypes.length ? (
          <>
            <dt className="text-muted-foreground">Customer type</dt>
            <dd className="flex flex-wrap gap-1.5">
              {m3.customerTypes.map((t) => (
                <span key={t.id} className="rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                  {t.name}
                  {isOtherName(t.name) && m3.customerTypeOther ? `: ${m3.customerTypeOther}` : ""}
                </span>
              ))}
            </dd>
          </>
        ) : null}
        {m3.gst && m3.gst.registered != null ? (
          <>
            <dt className="text-muted-foreground">GST</dt>
            <dd>{m3.gst.registered ? (m3.gst.gstin ?? "Registered") : "Not registered under GST"}</dd>
          </>
        ) : null}
        {m3.pendingDetails ? (
          <>
            <dt className="text-muted-foreground">Still to come</dt>
            <dd className="whitespace-pre-wrap">{m3.pendingDetails}</dd>
          </>
        ) : null}
        {m3.confirmation ? (
          <>
            <dt className="text-muted-foreground">Confirmed by</dt>
            <dd>
              <span className="font-medium">{kind ?? m3.confirmation.kind}</span> · {stamp(m3.confirmation.at)}
              {m3.confirmation.note ? <span className="block whitespace-pre-wrap text-muted-foreground">{m3.confirmation.note}</span> : null}
              {m3.po ? (
                <span className="block">
                  PO {m3.po.number}
                  {m3.po.date ? ` dated ${formatDate(m3.po.date)}` : ""}
                  {m3.po.amount ? ` for ${formatINR(Math.round(Number(m3.po.amount) * 100))}` : ""}
                </span>
              ) : null}
            </dd>
          </>
        ) : null}
      </dl>
      {m3.po?.query ? <PoQuery leadId={leadId} po={{ query: m3.po.query, settledAt: m3.po.settledAt, note: m3.po.note }} /> : null}
      {m3.items.length ? (
        <>
          <p className="mt-3 mb-1 text-sm font-medium">Asked for</p>
          <ul className="flex flex-col divide-y rounded-lg border text-sm">
            {m3.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2 wrap-anywhere">
                <span className="rounded-full border bg-secondary px-2 py-0.5 text-xs font-medium text-primary">{i.deptCode}</span>
                <span className="font-medium">{i.serviceName ?? i.deptName}</span>
                {i.quantity ? <span className="text-muted-foreground">× {i.quantity}</span> : null}
                {i.description ? <span className="basis-full text-muted-foreground">{i.description}</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Card>
  );
}

/** The customer's PO does not match the quotation: an open query until someone writes how it was settled. It never stops the enquiry. */
function PoQuery({ leadId, po }: { leadId: string; po: { query: string; settledAt: string | null; note: string | null } }) {
  const router = useRouter();
  const can = useCan();
  const [pending, start] = useTransition();
  const [dialog, askReason] = useAskReason();
  const settle = async () => {
    const note = await askReason({ title: "How was the PO query settled?", description: "For example: the customer sent a corrected PO, or the quotation was revised.", confirmLabel: "Mark as settled" });
    if (!note) return;
    start(async () => {
      const r = await settlePoQueryAction(leadId, note);
      if (!r.ok) return void toast.error(r.message);
      toast.success("The PO query is settled.");
      router.refresh();
    });
  };
  if (po.settledAt)
    return (
      <p className="mt-3 text-sm text-muted-foreground wrap-anywhere">
        PO query settled on {stamp(po.settledAt)}: {po.note} ({po.query})
      </p>
    );
  return (
    <div role="status" className="mt-3 flex flex-col items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 wrap-anywhere">
      {dialog}
      <p>
        <strong>The PO does not match the quotation.</strong> {po.query}
      </p>
      {can("crm.edit") ? (
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={settle}>
          Mark as settled
        </Button>
      ) : null}
    </div>
  );
}

/** Files on the enquiry: drag and drop to add (drawings in STEP, IGES and STL included), open or remove. */
export function FilesCard({ leadId, m3, onChanged }: { leadId: string; m3: M3; onChanged: () => void }) {
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const add = (list: UploadedFile[]) =>
    start(async () => {
      const r = await attachFilesToLeadAction(leadId, list.map((f) => ({ fileId: f.id, label: "Attachment" })));
      if (!r.ok) return void toast.error(r.message);
      toast.success(list.length === 1 ? "File attached" : `${list.length} files attached`);
      onChanged();
    });
  return (
    <Card title="Files" icon={Paperclip}>
      {reasonDialog}
      {m3.files.length ? (
        <ul className="mb-3 flex flex-col divide-y rounded-lg border text-sm">
          {m3.files.map((f) => (
            <li key={f.fileId} className="flex items-center gap-3 px-3 py-2">
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <a href={`/api/files/${f.fileId}`} target="_blank" rel="noopener" className="min-w-0 flex-1 truncate font-medium text-primary underline-offset-4 hover:underline">
                {f.fileName}
              </a>
              <span className="text-xs text-muted-foreground tabular-nums">{formatFileSize(f.size)}</span>
              <Can perm="crm.edit">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={pending}
                  aria-label={`Remove ${f.fileName}`}
                  onClick={() =>
                    start(async () => {
                      const reason = await askReason({ title: `Remove ${f.fileName}?`, description: "Say why it is being removed. It is kept in the history.", confirmLabel: "Remove" });
                      if (!reason) return;
                      const r = await removeLeadFileAction(leadId, f.fileId, reason);
                      if (!r.ok) return void toast.error(r.message);
                      onChanged();
                    })
                  }
                >
                  <Trash2 aria-hidden />
                </Button>
              </Can>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-3 text-sm text-muted-foreground">No files yet. Add the customer&apos;s drawings, purchase order or test details.</p>
      )}
      <Can perm="crm.edit">
        <FileDropzone env={m3.uploadEnv} onUploaded={add} disabled={pending} id={`lead-files-${leadId}`} />
      </Can>
    </Card>
  );
}

/** Emails saved on the enquiry (from the Outlook inbox). */
export function EmailsCard({ m3, onChanged }: { m3: M3; onChanged: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  return (
    <Card
      title="Emails"
      icon={Mail}
      action={
        <Can perm="crm.edit">
          <Button asChild size="sm" variant="ghost">
            <Link href="/crm/inbox">
              <Plus aria-hidden /> From inbox
            </Link>
          </Button>
        </Can>
      }
    >
      {reasonDialog}
      {!m3.emails.length ? <p className="text-sm text-muted-foreground">No emails saved here. Open the inbox to make an enquiry from an email or attach one to this enquiry.</p> : null}
      <ul className="flex flex-col gap-2">
        {m3.emails.map((e) => {
          const isOpen = open === e.id;
          return (
            <li key={e.id} className="rounded-lg border p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : e.id)} className="min-w-0 text-left">
                  <p className="font-medium">{e.subject || "(no subject)"}</p>
                  <p className="text-xs text-muted-foreground">
                    {e.fromName ?? e.fromEmail ?? "Unknown sender"} · {e.receivedAt ? stamp(e.receivedAt) : ""}
                  </p>
                </button>
                <Can perm="crm.edit">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={pending}
                    aria-label="Remove this email from the enquiry"
                    onClick={() =>
                      start(async () => {
                        const reason = await askReason({ title: "Remove this email from the enquiry?", description: "Say why it is being removed. It is kept in the history.", confirmLabel: "Remove" });
                        if (!reason) return;
                        const r = await removeEmailAction(e.id, reason);
                        if (!r.ok) return void toast.error(r.message);
                        onChanged();
                      })
                    }
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </Can>
              </div>
              {isOpen ? <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-secondary/40 p-3 font-sans whitespace-pre-wrap">{e.body}</pre> : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** NDAs of the company (an NDA is offered at the "NDA, if required" stage; it never blocks the enquiry). */
export function NdaCard({ leadId, m3, onChanged }: { leadId: string; m3: M3; onChanged: () => void }) {
  const [dlg, setDlg] = useState<{ signing: Nda | null } | null>(null);
  if (!m3.companyId) return null;
  const mine = m3.ndas.filter((n) => !n.leadId || n.leadId === leadId);
  return (
    <Card
      title="NDA"
      icon={ShieldCheck}
      action={
        <Can perm="crm.edit">
          <Button size="sm" variant="ghost" onClick={() => setDlg({ signing: null })}>
            <Plus aria-hidden /> Add
          </Button>
        </Can>
      }
    >
      {!mine.length ? <p className="text-sm text-muted-foreground">No NDA recorded. Add one if the customer asks for it: share ACDRI&apos;s NDA, or attach theirs.</p> : null}
      <ul className="flex flex-col gap-2">
        {mine.map((n) => (
          <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border p-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{NDA_KINDS[n.kind as keyof typeof NDA_KINDS]}</p>
              <p className="text-muted-foreground">
                {NDA_STATUSES[n.status as keyof typeof NDA_STATUSES]}
                {n.sharedOn ? ` · shared ${formatDate(n.sharedOn)}` : ""}
                {n.signedOn ? ` · signed ${formatDate(n.signedOn)}` : ""}
              </p>
            </div>
            {n.fileId ? (
              <a href={`/api/files/${n.fileId}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline">
                <FileText className="size-4" aria-hidden /> {n.fileName ?? "View"}
              </a>
            ) : n.fileLocked ? (
              <span className="text-muted-foreground">A copy is kept. Only some people can open it.</span>
            ) : null}
            {n.kind === "ACDRI" && n.status === "SHARED" ? (
              <Can perm="crm.edit">
                <Button size="sm" variant="outline" onClick={() => setDlg({ signing: { ...n, note: null, leadNo: null } as Nda })}>
                  Upload signed copy
                </Button>
              </Can>
            ) : null}
          </li>
        ))}
      </ul>
      <NdaDialog state={dlg} companyId={m3.companyId} leadId={leadId} env={m3.uploadEnv} templateId={m3.ndaTemplateId} onClose={() => setDlg(null)} onSaved={onChanged} />
    </Card>
  );
}

/**
 * The Test Request Form of this enquiry (Quotations, Module 4): made when the enquiry moves to the Test Request Form stage or with the button below,
 * sent by email once email is connected (until then it waits in the outbox), and the dates it went out and came back.
 */
export function TrfCard({ leadId, m3, onChanged }: { leadId: string; m3: M3; onChanged: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const [dlg, setDlg] = useState<"SENT" | "RECEIVED" | null>(null);
  const [on, setOn] = useState("");
  const t = m3.trf;
  const form = t.form;
  const refresh = () => {
    onChanged();
    router.refresh();
  };
  const make = (again: boolean) =>
    start(async () => {
      const r = await buildTrfAction(leadId, again);
      if (!r.ok) return void toast.error(r.message);
      toast.success(r.data.toEmail ? `Test Request Form made and put in the outbox for ${r.data.toEmail}.` : "Test Request Form made. The enquiry has no email address yet, so it is not in the outbox.");
      refresh();
    });
  const openDate = (what: "SENT" | "RECEIVED") => {
    setOn(todayInIndia());
    setDlg(what);
  };
  const saveDate = () =>
    start(async () => {
      const what = dlg;
      if (!what) return;
      const existing = what === "SENT" ? t.sentOn : t.receivedOn;
      let reason: string | undefined;
      if (existing) {
        const r = await askReason({ title: "Change the date?", description: `It was recorded as ${formatDate(existing)}. Say why it is changed.`, confirmLabel: "Change the date" });
        if (!r) return;
        reason = r;
      }
      const res = await markTrfAction(leadId, what, on, reason);
      if (!res.ok) return void toast.error(res.message);
      toast.success(what === "SENT" ? "Noted as sent." : "Noted as received.");
      setDlg(null);
      refresh();
    });
  return (
    <Card
      title="Test Request Form"
      icon={FileText}
      action={
        <Can perm="quotes.trf">
          {form ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => make(true)} disabled={pending}>
              Make it again
            </Button>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => make(false)} disabled={pending}>
              <Plus aria-hidden /> Make the form now
            </Button>
          )}
        </Can>
      }
    >
      {reasonDialog}
      {!form ? (
        <p className="text-sm text-muted-foreground">No form yet. It is made as a Word file when the enquiry moves to Test Request Form, or now with the button above.</p>
      ) : (
        <div className="flex flex-col gap-2 text-sm">
          <p>
            Made {stamp(form.madeAt)}
            {form.deptCode ? ` for ${form.deptCode}` : ""} · {form.items} {form.items === 1 ? "item" : "items"} · <span className="font-medium">{form.status === "RECEIVED" ? "Received back" : form.status === "SENT" ? "Sent" : "Not sent yet"}</span>
          </p>
          <p>
            <Can perm="quotes.trf">
              <a className="inline-flex items-center gap-1 text-primary underline" href={`/api/trf/${form.id}/docx`} download>
                <Download className="size-4" aria-hidden /> Download the Word file
              </a>
            </Can>
          </p>
          <p className="text-muted-foreground">
            {t.email
              ? t.email.status === "SENT"
                ? `Email sent to ${t.email.toEmail}.`
                : t.email.status === "FAILED"
                  ? `The email could not be sent: ${t.email.error ?? "unknown problem"}.`
                  : `Email to ${t.email.toEmail || "the customer"} is waiting in the outbox (email is not connected yet).`
              : "No email has been made."}
          </p>
          <div className="grid gap-1 sm:grid-cols-2">
            <p>
              <span className="text-muted-foreground">Sent to the customer: </span>
              {t.sentOn ? formatDate(t.sentOn) : "not recorded"}
            </p>
            <p>
              <span className="text-muted-foreground">Received back: </span>
              {t.receivedOn ? formatDate(t.receivedOn) : "not recorded"}
            </p>
          </div>
          <Can perm="quotes.trf">
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => openDate("SENT")} disabled={pending}>
                {t.sentOn ? "Change the sent date" : "Record: sent"}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => openDate("RECEIVED")} disabled={pending}>
                {t.receivedOn ? "Change the received date" : "Record: received back"}
              </Button>
            </div>
          </Can>
        </div>
      )}
      <Dialog open={!!dlg} onOpenChange={(o) => !o && setDlg(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dlg === "SENT" ? "When was the form sent?" : "When did the form come back?"}</DialogTitle>
            <DialogDescription>This is kept on the enquiry and in its history.</DialogDescription>
          </DialogHeader>
          <Input type="date" value={on} onChange={(e) => setOn(e.target.value)} aria-label="Date" />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDlg(null)}>
              Cancel
            </Button>
            <Button type="button" onClick={saveDate} disabled={pending || !on}>
              Save the date
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/** Lab work (Module 6): the feasibility form of this enquiry (CRM stage 4, Feasibility Check). Opens the form, or links to the one that exists. */
export function FeasibilityCard({ leadId, m3 }: { leadId: string; m3: M3 }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!m3.lab) return null;
  const f = m3.lab.feasibility;
  const open = () =>
    start(async () => {
      const r = await openFeasibilityAction(leadId);
      if (!r.ok) return void toast.error(r.message);
      router.push(`/lab/feasibility/${r.data.id}`);
    });
  return (
    <Card title="Feasibility form" icon={ClipboardCheck}>
      {f ? (
        <p className="text-sm">
          <Link href={`/lab/feasibility/${f.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
            Open the feasibility form
          </Link>{" "}
          <span className="text-muted-foreground">
            ({f.status === "APPROVED" ? "approved" : f.status === "CHECKED" ? "checked" : "draft"}
            {f.decision ? `, ${f.decision}` : ""})
          </span>
        </p>
      ) : m3.lab.mayOpen ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>Can the lab do this work? Record it in the feasibility form.</span>
          <Button type="button" size="sm" disabled={pending} onClick={open}>
            {pending ? "Opening…" : "Open the feasibility form"}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No feasibility form yet.</p>
      )}
    </Card>
  );
}

/** Material the customer sent for a feasibility check, before there is a project. Store records it in Projects > Inward register. */
export function MaterialCard({ m3 }: { m3: M3 }) {
  if (!m3.material.length) return null;
  return (
    <Card title="Material received" icon={ArrowDownToLine}>
      <ul className="flex flex-col gap-2 text-sm wrap-anywhere">
        {m3.material.map((e) => (
          <li key={e.id}>
            <p>
              <span className="font-medium">{e.number}</span> · {formatDate(e.receivedOn)}, received by {e.receivedByName}
              {e.returnedOn ? `, sent back on ${formatDate(e.returnedOn)}` : ""}
            </p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {e.items.map((i, k) => (
                <li key={k}>
                  {i.description} - {i.quantity} {i.unit ?? ""}
                  {i.returnable ? " (returnable)" : ""}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/**
 * The enquiry moves to the Outsource case: its feasibility form says Not feasible, or straight from any open stage with no form. It stays open and is NOT lost. Whoever signs off the feasibility result of the
 * enquiry's department may move it (or take it back); the Purchase team gets a bell notice and asks the vendors.
 */
export function OutsourceCard({ leadId, m3 }: { leadId: string; m3: M3 }) {
  const router = useRouter();
  const can = useCan();
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const o = m3.outsource;
  if (!o || (!o.on && !o.may)) return null;
  const submit = () =>
    start(async () => {
      const r = await moveToOutsourceAction(leadId, reason, note);
      if (!r.ok) return void toast.error(r.message);
      toast.success(r.data.noticed ? "Moved to Outsource. The Purchase team has been told." : "Moved to Outsource.");
      setOpen(false);
      setReason("");
      setNote("");
      router.refresh();
    });
  const back = async () => {
    const why = await askReason({ title: "Take this enquiry back in-house?", description: "It stops being an Outsource enquiry. Vendor enquiries already made are kept. Please say why.", confirmLabel: "Back in-house" });
    if (!why) return;
    start(async () => {
      const r = await moveBackInHouseAction(leadId, why);
      if (!r.ok) return void toast.error(r.message);
      toast.success("Back in-house.");
      router.refresh();
    });
  };
  return (
    <Card title="Outsource" icon={Truck}>
      {o.on ? (
        <div className="flex flex-col gap-2 text-sm wrap-anywhere">
          <p>
            <span className="rounded-full border border-teal-300 bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-900">Outsource</span>{" "}
            {o.reason}
            {o.detail ? <span className="text-muted-foreground"> ({o.detail})</span> : null}
            {o.at ? <span className="text-muted-foreground">, on {stamp(o.at)}</span> : null}. The enquiry is still open.
          </p>
          <p className="text-muted-foreground">
            {o.vendors && o.vendors.enquiries
              ? `Purchase has asked ${o.vendors.asked} vendor${o.vendors.asked === 1 ? "" : "s"}: ${o.vendors.answered} answered, ${o.vendors.canDo} can do it (fully or in part).`
              : "The Purchase team asks the vendors if they can do it and records their answers."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {can("purchase.view") ? (
              <Link href={`/purchase/enquiries/${leadId}`} className="font-medium text-primary underline-offset-4 hover:underline">
                Open the vendor enquiries
              </Link>
            ) : null}
            {o.may ? (
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={back}>
                Back in-house
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            {o.formSaysNo ? "The feasibility form says Not feasible. If a vendor can do the work, move this enquiry to Outsource." : "Does a vendor have to do this? Move the enquiry to Outsource now. No feasibility form is needed."} It stays open and is not counted as lost.
          </span>
          <Button type="button" size="sm" disabled={pending} onClick={() => setOpen(true)}>
            Move to Outsource
          </Button>
        </div>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{o.formSaysNo ? "Not feasible in-house" : "Straight to Outsource"}</DialogTitle>
            <DialogDescription>The enquiry stays open and is flagged Outsource. The Purchase team is told and asks the vendors.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 text-sm">
            <label className="flex flex-col gap-1 font-medium">
              <span className="text-muted-foreground">Why does this go to a vendor?</span>
              <select className={selectCls} value={reason} onChange={(e) => setReason(e.target.value)}>
                <option value="">Choose a reason</option>
                {o.reasons.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
                <option value={OTHER_REASON}>{OTHER_REASON}</option>
              </select>
            </label>
            {reason === OTHER_REASON ? (
              <label className="flex flex-col gap-1 font-medium">
                <span className="text-muted-foreground">Write the reason</span>
                <textarea className={textareaCls} value={note} maxLength={500} rows={3} onChange={(e) => setNote(e.target.value)} />
              </label>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={submit} disabled={pending || !reason}>
              {pending ? "Moving…" : "Move to Outsource"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {reasonDialog}
    </Card>
  );
}

/** Projects (Module 5): once the customer has confirmed, the project opens by itself; this card links to it, or opens it when it could not. */
export function ProjectCard({ leadId, m3 }: { leadId: string; m3: M3 }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const can = useCan();
  if (!m3.confirmation && !m3.projectLink) return null;
  const link = m3.projectLink;
  const open = () =>
    start(async () => {
      const r = await openProjectAction(leadId);
      if (!r.ok) return void toast.error(r.message);
      toast.success(r.data.created ? "The project is open." : "This enquiry already has a project.");
      router.refresh();
    });
  return (
    <Card title="Project" icon={FolderKanban}>
      {link ? (
        <p className="text-sm">
          {can("projects.view") ? (
            <Link href={`/projects/${link.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
              Open project {link.ref} on the Project board
            </Link>
          ) : (
            <span>Project {link.ref} is open.</span>
          )}
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>The customer has confirmed, but no project is open yet.</span>
          <Can perm="projects.edit">
            <Button type="button" size="sm" disabled={pending} onClick={open}>
              Open project
            </Button>
          </Can>
        </div>
      )}
    </Card>
  );
}
