"use client";

import { AlertTriangle, FileText, Mail, Paperclip, Plus, ScrollText, ShieldCheck, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Can } from "@/components/auth/permissions-provider";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAskReason } from "@/components/common/reason-dialog";
import { Button } from "@/components/ui/button";
import { attachFilesToLeadAction, removeEmailAction, removeLeadFileAction } from "@/lib/actions/crm";
import type { LeadDetail } from "@/lib/crm-data";
import { CONFIRMATION_KINDS, type ConfirmationKind } from "@/lib/crm/stage-asks";
import { NDA_KINDS, NDA_STATUSES } from "@/lib/crm/companies";
import { formatDate } from "@/lib/format";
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
export function EnquiryFacts({ m3, sourceName }: { m3: M3; sourceName: string }) {
  const kind = m3.confirmation ? CONFIRMATION_KINDS[m3.confirmation.kind as ConfirmationKind] : null;
  const hasAny = m3.enquiryDate || m3.customerTypes.length || m3.items.length || m3.pendingDetails || m3.confirmation || m3.gst?.registered != null;
  if (!hasAny) return null;
  return (
    <Card title="Enquiry" icon={ScrollText}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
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
            </dd>
          </>
        ) : null}
      </dl>
      {m3.items.length ? (
        <>
          <p className="mt-3 mb-1 text-sm font-medium">Asked for</p>
          <ul className="flex flex-col divide-y rounded-lg border text-sm">
            {m3.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2">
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

/** NDAs of the company (an NDA is offered at the "NDA, if required" step; it never blocks the enquiry). */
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

/** Where the Test Request Form will come from (Quotations, the next module). */
export function TestRequestHook() {
  return (
    <section className="rounded-xl border border-dashed p-4 text-sm">
      <h3 className="mb-1 flex items-center gap-2 font-semibold text-primary">
        <FileText className="size-4" aria-hidden /> Test Request Form
      </h3>
      <p className="text-muted-foreground">The Test Request Form (as a Word file), rate cards and discounts come with Quotations.</p>
    </section>
  );
}
