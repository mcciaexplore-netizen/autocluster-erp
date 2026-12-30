"use client";

import { Download, Eye } from "lucide-react";
import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAskReason } from "@/components/common/reason-dialog";
import { Field } from "@/components/forms/field";
import { Fact, Notice, Section } from "@/components/maintenance/ui";
import { FormDialog, fieldCls, stamp, Tag, useAct } from "@/components/projects/ui";
import { textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { saveDocumentDraftAction, setDocumentWithdrawnAction, stepDocumentVersionAction } from "@/lib/actions/documents";
import type { DocumentDetailView } from "@/lib/documents-data";
import { DOC_LIMIT } from "@/lib/documents/rules";
import { formatDate } from "@/lib/format";
import { DocumentFormDialog } from "./document-form";
import { HistoryList, VersionTag } from "./ui";

type Version = DocumentDetailView["versions"][number];

export function DocumentDetail({ data }: { data: DocumentDetailView }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [editing, setEditing] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [approving, setApproving] = useState(false);
  const [reviewOn, setReviewOn] = useState("");
  const open = data.versions.find((v) => v.status === "DRAFT" || v.status === "CHECKING" || v.status === "APPROVING");
  const current = data.versions.find((v) => v.status === "CURRENT");
  const old = data.versions.filter((v) => v.status === "SUPERSEDED");
  const step = (s: string, done: string, extra: object = {}) => open && run(() => stepDocumentVersionAction(open.id, s, extra), done, () => setApproving(false));
  async function sendBack() {
    const note = await askReason({ title: "Send this version back?", description: "The owner sees what you write and can put it right.", confirmLabel: "Send back" });
    if (note) step("RETURN", "Sent back", { note });
  }
  async function withdraw() {
    const reason = await askReason(data.withdrawn ? { title: "Bring this document back?", description: "Staff will see its current version again.", confirmLabel: "Bring back" } : { title: "Withdraw this document?", description: "Staff will no longer see it. Nothing is deleted, and it can be brought back.", confirmLabel: "Withdraw the document" });
    if (reason) run(() => setDocumentWithdrawnAction(data.id, !data.withdrawn, reason), data.withdrawn ? "The document is back in use" : "Document withdrawn");
  }
  return (
    <div className="flex flex-col gap-4">
      {reasonDialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold wrap-anywhere">{data.title}</h1>
          <p className="text-muted-foreground wrap-anywhere">{data.number}</p>
        </div>
        {data.can.manage ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(true)}>
              Change the details
            </Button>
            <Button type="button" variant="ghost" disabled={pending} onClick={() => void withdraw()}>
              {data.withdrawn ? "Bring back" : "Withdraw"}
            </Button>
          </div>
        ) : null}
      </div>
      {data.withdrawn ? <Notice tone="warn">This document is withdrawn: only the Quality Manager and Admin see it. Reason: {data.withdrawn.reason}</Notice> : null}

      <Section title="Details">
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Type">{data.type}</Fact>
          <Fact label="Department">{data.dept}</Fact>
          <Fact label="Owner">{data.owner}</Fact>
          <Fact label="Review date">
            {data.reviewOn ? formatDate(data.reviewOn) : ""} {data.reviewDue ? <Tag tone="late">Due for review</Tag> : null}
          </Fact>
        </dl>
      </Section>

      <Section title="Current version" hint={`Every page of a copy says “${data.stamp}”.`}>
        {current ? <VersionCard documentId={data.id} v={current} /> : <p className="text-muted-foreground">No version is approved yet.</p>}
      </Section>

      {open || data.can.draft ? (
        <Section title="Next version" hint="Written by the owner, checked by the HOD, approved by the Quality Manager.">
          {open ? (
            <div className="flex flex-col gap-3">
              <VersionCard documentId={data.id} v={open} />
              {open.returnedNote ? <Notice tone="warn">Sent back: {open.returnedNote}</Notice> : null}
              {data.waitsFor ? <p className="text-sm text-muted-foreground wrap-anywhere">Waiting for: {data.waitsFor}</p> : null}
            </div>
          ) : (
            <p className="text-muted-foreground">No new version is being written.</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {data.can.draft ? (
              <Button type="button" variant={open ? "outline" : "default"} onClick={() => setDraftOpen(true)}>
                {open ? "Change the draft" : "Add a version"}
              </Button>
            ) : null}
            {data.can.send ? (
              <Button type="button" disabled={pending} onClick={() => step("SEND", "Sent for checking")}>
                Send for checking
              </Button>
            ) : null}
            {data.can.check ? (
              <Button type="button" disabled={pending} onClick={() => step("CHECK", "Checked. It waits for the Quality Manager now.")}>
                Checked, send for approval
              </Button>
            ) : null}
            {data.can.approve ? (
              <Button type="button" disabled={pending} onClick={() => setApproving(true)}>
                Approve
              </Button>
            ) : null}
            {data.can.check || data.can.approve ? (
              <Button type="button" variant="outline" disabled={pending} onClick={() => void sendBack()}>
                Send back
              </Button>
            ) : null}
            {data.can.takeBack ? (
              <Button type="button" variant="ghost" disabled={pending} onClick={() => step("TAKE_BACK", "It is a draft again")}>
                Take back to change
              </Button>
            ) : null}
          </div>
        </Section>
      ) : null}

      {data.can.manage ? (
        <Section title="Earlier versions" hint="Only the Quality Manager and Admin see these. Each copy is marked Superseded.">
          {old.length ? (
            <div className="flex flex-col gap-3">
              {old.map((v) => (
                <VersionCard key={v.id} documentId={data.id} v={v} />
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground">None.</p>
          )}
        </Section>
      ) : null}

      {data.history.length ? (
        <Section title="History">
          <HistoryList rows={data.history} />
        </Section>
      ) : null}

      {editing ? <DocumentFormDialog id={data.id} value={{ number: data.number, title: data.title, typeId: String(data.typeId), deptCode: data.deptCode ?? "", ownerId: data.ownerId ?? "", reviewOn: data.reviewOn ?? "" }} types={data.types} depts={data.depts} people={data.people} onClose={() => setEditing(false)} /> : null}
      {draftOpen ? <DraftDialog data={data} open={open} onClose={() => setDraftOpen(false)} /> : null}
      <FormDialog open={approving} onOpenChange={setApproving} title={`Approve version ${open?.version ?? ""}?`} description={current ? `Version ${current.version} becomes Superseded.` : "It becomes the current version."} submitLabel="Approve" pending={pending} onSubmit={() => step("APPROVE", "Approved. It is the current version now.", { reviewOn })}>
        <Field label="Next review date" optional helper={data.reviewOn ? `Now ${formatDate(data.reviewOn)}. Leave empty to keep it.` : "The Quality Manager and the HOD are reminded on this date."}>
          {(p) => <input {...p} type="date" value={reviewOn} onChange={(e) => setReviewOn(e.target.value)} className={fieldCls} />}
        </Field>
      </FormDialog>
    </div>
  );
}

function VersionCard({ documentId, v }: { documentId: string; v: Version }) {
  const href = `/documents/${documentId}/file?version=${v.id}`;
  return (
    <div className="rounded-xl border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="wrap-anywhere">Version {v.version}</strong>
        <VersionTag status={v.status} />
      </div>
      {v.changeNote ? <p className="mt-1 text-sm whitespace-pre-line wrap-anywhere">What changed: {v.changeNote}</p> : null}
      <p className="mt-1 text-sm text-muted-foreground wrap-anywhere">
        Written by {v.writtenBy || "someone"}, {stamp(v.writtenAt)}
        {v.checkedBy && v.checkedAt ? ` · Checked by ${v.checkedBy}, ${stamp(v.checkedAt)}` : ""}
        {v.approvedBy && v.approvedAt ? ` · Approved by ${v.approvedBy}, ${stamp(v.approvedAt)}` : ""}
        {v.supersededAt ? ` · Superseded ${stamp(v.supersededAt)}` : ""}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button asChild size="sm" variant="outline">
          <a href={href} target="_blank" rel="noreferrer">
            <Eye aria-hidden /> Open or print
          </a>
        </Button>
        <Button asChild size="sm" variant="outline">
          <a href={`${href}&download=1`}>
            <Download aria-hidden /> Download
          </a>
        </Button>
        {v.sourceFileId && v.sourceOpens ? (
          <Button asChild size="sm" variant="ghost" className="max-w-full">
            <a href={`${href}&source=1`}>
              <span className="truncate">Working file: {v.sourceName}</span>
            </a>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function FileBox({ label, hint, file, onChange, env, id }: { label: string; hint: string; file: { id: string; name: string } | null; onChange: (f: { id: string; name: string } | null) => void; env: DocumentDetailView["uploadEnv"]; id: string }) {
  return (
    <div>
      <p className="mb-1.5 text-base font-medium">{label}</p>
      {file ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
          <span className="min-w-0 wrap-anywhere">{file.name}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => onChange(null)}>
            Remove
          </Button>
        </div>
      ) : (
        <FileDropzone id={id} env={env} multiple={false} hint={hint} onUploaded={(f) => f[0] && onChange({ id: f[0].id, name: f[0].name })} />
      )}
    </div>
  );
}

function DraftDialog({ data, open, onClose }: { data: DocumentDetailView; open: Version | undefined; onClose: () => void }) {
  const { pending, run } = useAct();
  const [version, setVersion] = useState(open?.version ?? "");
  const [note, setNote] = useState(open?.changeNote ?? "");
  const [pdf, setPdf] = useState(open ? { id: open.fileId, name: open.fileName } : null);
  const [source, setSource] = useState(open?.sourceFileId ? { id: open.sourceFileId, name: open.sourceName ?? "File" } : null);
  return (
    <FormDialog open onOpenChange={(o) => !o && onClose()} title={open ? "Change the draft" : "Add a version"} pending={pending} onSubmit={() => run(() => saveDocumentDraftAction(data.id, { version, fileId: pdf?.id ?? "", sourceFileId: source?.id ?? null, changeNote: note }), "Draft saved. Send it for checking when it is ready.", onClose)}>
      <Field label="Version" required helper="As your document numbering has it, for example 1 or 02.">
        {(p) => <input {...p} value={version} onChange={(e) => setVersion(e.target.value)} maxLength={DOC_LIMIT.version} className={fieldCls} autoComplete="off" />}
      </Field>
      <FileBox id="doc-pdf" label="The document (PDF) *" hint="Drag the PDF here, or choose it" file={pdf} onChange={setPdf} env={data.uploadEnv} />
      <FileBox id="doc-source" label="Working file (optional)" hint="The Word or Excel file it was made from" file={source} onChange={setSource} env={data.uploadEnv} />
      <Field label="What changed" optional>
        {(p) => <textarea {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={DOC_LIMIT.note} rows={3} className={textareaCls} />}
      </Field>
    </FormDialog>
  );
}
