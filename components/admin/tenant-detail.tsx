"use client";

import { ExternalLink, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useAskReason } from "@/components/common/reason-dialog";
import { FileDropzone } from "@/components/common/file-dropzone";
import { Field } from "@/components/forms/field";
import { FormDialog, Tag, fieldCls, stamp, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { addAgreementAction, addTenantNoteAction, endAgreementAction, setTenantStatusAction, updateAgreementAction } from "@/lib/actions/admin-tenants";
import { ADM_LIMIT, isIsoDay } from "@/lib/admin/rules";
import type { AgreementRow, FileRef, TenantDetailView } from "@/lib/admin/views";
import type { BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { rupees } from "@/lib/admin/format";
import { AgreementRates } from "./agreement-rates";
import { AgreementTag, Fact, Section } from "./ui";

const fileLink = "inline-flex items-center gap-1.5 font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

function AgreementFile({ env, file, setFile, id }: { env: BlobEnv; file: FileRef | null; setFile: (f: FileRef | null) => void; id: string }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-base font-medium">
        Agreement file <span className="font-normal text-muted-foreground">(PDF or picture, optional)</span>
      </span>
      {file ? (
        <p className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          <button type="button" onClick={() => setFile(null)} className="text-muted-foreground hover:text-foreground">
            Remove
          </button>
        </p>
      ) : null}
      <FileDropzone env={env} multiple={false} id={id} onUploaded={(f) => f[0] && setFile({ id: f[0].id, name: f[0].name })} hint="The signed agreement, a PDF or a picture, up to 50 MB." />
    </div>
  );
}

function AddAgreementDialog({ onOpenChange, data }: { onOpenChange: (o: boolean) => void; data: TenantDetailView }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ spaceId: "", agreementNo: "", startsOn: data.today, endsOn: "", areaSqFt: "", monthlyRent: "", notes: "" });
  const [file, setFile] = useState<FileRef | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof v, x: string) => setV((p) => ({ ...p, [k]: x }));
  const space = data.spaces.find((s) => s.id === v.spaceId);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      wide
      title="Add an agreement"
      description={`${data.tenant.name} takes a space for a stretch of time. The monthly rent here is the first rent of the agreement.`}
      submitLabel="Add the agreement"
      pending={pending}
      onSubmit={() => {
        if (!v.spaceId) return setError("Please choose the space.");
        if (!isIsoDay(v.startsOn) || !isIsoDay(v.endsOn)) return setError("Please choose the start and end dates of the agreement.");
        if (v.endsOn < v.startsOn) return setError("The agreement cannot end before it starts.");
        if (!v.monthlyRent.trim()) return setError("Please enter the monthly rent.");
        setError(null);
        run(() => addAgreementAction({ tenantId: data.tenant.id, ...v, fileId: file?.id ?? null }), "Agreement added", () => onOpenChange(false));
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Space" required helper={data.spaces.length ? undefined : "No space is in the list yet. Add one on the Spaces tab."}>
          {(p) => (
            <select {...p} value={v.spaceId} onChange={(e) => set("spaceId", e.target.value)} className={fieldCls}>
              <option value="">Choose the space</option>
              {data.spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.areaSqFt ? ` (${Number(s.areaSqFt).toLocaleString("en-IN")} sq ft)` : ""}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Agreement number" optional>
          {(p) => <input {...p} value={v.agreementNo} onChange={(e) => set("agreementNo", e.target.value)} maxLength={ADM_LIMIT.id} className={fieldCls} autoComplete="off" />}
        </Field>
        <Field label="Starts on" required>
          {(p) => <input {...p} type="date" value={v.startsOn} onChange={(e) => set("startsOn", e.target.value)} className={fieldCls} />}
        </Field>
        <Field label="Ends on" required>
          {(p) => <input {...p} type="date" min={v.startsOn} value={v.endsOn} onChange={(e) => set("endsOn", e.target.value)} className={fieldCls} />}
        </Field>
        <Field label="Monthly rent, in rupees" required helper="For example 25000 or 1,25,000.50. A revised rent is asked for later and approved.">
          {(p) => <input {...p} value={v.monthlyRent} onChange={(e) => set("monthlyRent", e.target.value)} inputMode="decimal" className={fieldCls} autoComplete="off" />}
        </Field>
        <Field label="Area, in square feet" optional helper={space?.areaSqFt ? `The space is ${Number(space.areaSqFt).toLocaleString("en-IN")} sq ft; leave empty to use that.` : undefined}>
          {(p) => <input {...p} value={v.areaSqFt} onChange={(e) => set("areaSqFt", e.target.value)} inputMode="decimal" className={fieldCls} autoComplete="off" />}
        </Field>
      </div>
      <Field label="Notes" optional>
        {(p) => <Textarea {...p} value={v.notes} onChange={(e) => set("notes", e.target.value)} maxLength={ADM_LIMIT.text} rows={3} />}
      </Field>
      <AgreementFile env={data.uploadEnv} file={file} setFile={setFile} id="adm-agreement-new" />
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
  );
}

function EditAgreementDialog({ agreement, env, onOpenChange }: { agreement: AgreementRow; env: BlobEnv; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [no, setNo] = useState(agreement.agreementNo);
  const [area, setArea] = useState(agreement.areaSqFt ? String(Number(agreement.areaSqFt)) : "");
  const [notes, setNotes] = useState(agreement.notes);
  const [file, setFile] = useState<FileRef | null>(agreement.file);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title="Change the agreement"
      description="Its number, area, file and notes. The dates and the rent are not changed here."
      submitLabel="Save"
      pending={pending}
      onSubmit={() => run(() => updateAgreementAction({ id: agreement.id, agreementNo: no, areaSqFt: area, fileId: file?.id ?? null, notes }), "Agreement saved", () => onOpenChange(false))}
    >
      <Field label="Agreement number" optional>
        {(p) => <input {...p} value={no} onChange={(e) => setNo(e.target.value)} maxLength={ADM_LIMIT.id} className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Area, in square feet" optional>
        {(p) => <input {...p} value={area} onChange={(e) => setArea(e.target.value)} inputMode="decimal" className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Notes" optional>
        {(p) => <Textarea {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={ADM_LIMIT.text} rows={3} />}
      </Field>
      <AgreementFile env={env} file={file} setFile={setFile} id={`adm-agreement-${agreement.id}`} />
    </FormDialog>
  );
}

function EndAgreementDialog({ agreement, today, onOpenChange }: { agreement: AgreementRow; today: string; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const clamp = (d: string) => (d < agreement.startsOn ? agreement.startsOn : d > agreement.endsOn ? agreement.endsOn : d);
  const [day, setDay] = useState(clamp(today));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title="End the agreement"
      description="Use this when the tenant leaves before the end date. The agreement stays in the list as Ended, with your reason. Nothing is deleted."
      submitLabel="End the agreement"
      pending={pending}
      onSubmit={() => {
        if (!isIsoDay(day)) return setError("Please choose the day the agreement ended.");
        if (reason.trim().length < 5) return setError("Please write the reason (at least 5 letters).");
        setError(null);
        run(() => endAgreementAction(agreement.id, day, reason.trim()), "Agreement ended", () => onOpenChange(false));
      }}
    >
      <Field label="Last day of the agreement" required helper={`Between ${formatDate(agreement.startsOn)} and ${formatDate(agreement.endsOn)}.`}>
        {(p) => <input {...p} type="date" min={agreement.startsOn} max={agreement.endsOn} value={day} onChange={(e) => setDay(e.target.value)} className={fieldCls} />}
      </Field>
      <Field label="Reason" required>
        {(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={ADM_LIMIT.reason} rows={3} />}
      </Field>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
  );
}

function NoteDialog({ tenantId, onOpenChange }: { tenantId: string; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title="Add a note"
      description="How the stay is going, what the tenant said, anything to remember. It is kept with today's date and your name."
      submitLabel="Add the note"
      pending={pending}
      onSubmit={() => {
        if (note.trim().length < 3) return setError("Please write the note.");
        setError(null);
        run(() => addTenantNoteAction(tenantId, note.trim()), "Note added", () => onOpenChange(false));
      }}
    >
      <Field label="Note" required>
        {(p) => <Textarea {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={ADM_LIMIT.text} rows={4} />}
      </Field>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
  );
}

function AgreementCard({ a, data, onEdit, onEnd }: { a: AgreementRow; data: TenantDetailView; onEdit: () => void; onEnd: () => void }) {
  const manage = data.can.manage;
  return (
    <li className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-lg font-semibold wrap-anywhere">{a.spaceName}</p>
          {a.agreementNo ? <p className="text-sm text-muted-foreground wrap-anywhere">Agreement {a.agreementNo}</p> : null}
        </div>
        <AgreementTag state={a.state} />
      </div>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Period">
          {formatDate(a.startsOn)} to {formatDate(a.endsOn)}
        </Fact>
        <Fact label="Rent now">{a.rentNowPaise == null ? "" : `${rupees(a.rentNowPaise)} a month`}</Fact>
        <Fact label="Area">{a.areaSqFt ? `${Number(a.areaSqFt).toLocaleString("en-IN")} sq ft` : ""}</Fact>
        {a.status === "ENDED" ? <Fact label="Ended on">{a.endedOn ? formatDate(a.endedOn) : ""}</Fact> : null}
      </dl>
      {a.status === "ENDED" && a.endReason ? <p className="rounded-xl border bg-muted/40 p-3 text-sm wrap-anywhere">Ended early. Reason: {a.endReason}</p> : null}
      {a.notes ? <p className="whitespace-pre-wrap text-sm wrap-anywhere">{a.notes}</p> : null}
      <div>
        <p className="mb-1 text-sm font-medium">Rent periods</p>
        <ul className="flex flex-col divide-y rounded-xl border text-sm">
          {a.periods.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-2.5">
              <span>
                {formatDate(p.fromDate)} to {formatDate(p.toDate)}
              </span>
              <span className="font-medium">{rupees(p.monthlyRentPaise)} a month</span>
              {p.reason ? <span className="w-full text-muted-foreground wrap-anywhere">{p.reason}</span> : null}
            </li>
          ))}
        </ul>
      </div>
      <AgreementRates a={a} can={data.can} today={data.today} yearlyRisePct={data.yearlyRisePct} />
      {a.file ? (
        <a href={`/api/files/${a.file.id}`} target="_blank" rel="noopener" className={fileLink}>
          <ExternalLink className="size-4 shrink-0" aria-hidden /> {a.file.name}
        </a>
      ) : null}
      {manage && a.status === "ACTIVE" ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onEdit}>
            <Pencil aria-hidden /> Change the agreement
          </Button>
          <Button size="sm" variant="outline" onClick={onEnd}>
            End the agreement
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/** One tenant: their details, agreements with every rent period, notes, and History. Changing buttons only show for those who may change. */
export function TenantDetail({ data }: { data: TenantDetailView }) {
  const t = data.tenant;
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [adding, setAdding] = useState(false);
  const [noting, setNoting] = useState(false);
  const [editing, setEditing] = useState<AgreementRow | null>(null);
  const [ending, setEnding] = useState<AgreementRow | null>(null);
  const ended = t.status === "ENDED";

  async function changeStatus() {
    const reason = await askReason(
      ended
        ? { title: "Mark this tenant Active again?", description: "Use this when the tenant comes back. Your reason is kept in History.", confirmLabel: "Mark Active" }
        : { title: "Mark this tenant as Ended?", description: "Use this when the tenant has left. Every agreement must be ended first. The tenant stays in the list, with everything kept, and your reason goes to History.", confirmLabel: "Mark Ended" },
    );
    if (reason) run(() => setTenantStatusAction(t.id, ended ? "ACTIVE" : "ENDED", reason), ended ? "Marked Active" : "Marked Ended");
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/admin/tenants" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
          ← All tenants
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold wrap-anywhere">{t.name}</h1>
            {ended ? (
              <div className="mt-2">
                <Tag tone="cancelled">Ended</Tag>
              </div>
            ) : null}
          </div>
          {data.can.manage ? (
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <Link href={`/admin/tenants/${t.id}/edit`}>
                  <Pencil aria-hidden /> Change the details
                </Link>
              </Button>
              <Button variant="outline" disabled={pending} onClick={() => void changeStatus()}>
                {ended ? "Mark Active again" : "Mark as Ended"}
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      <Section title="Company details">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label="Contact person">{t.contactName}</Fact>
          <Fact label="Phone">{t.phone}</Fact>
          <Fact label="Email">{t.email}</Fact>
          <Fact label="PAN">{t.pan}</Fact>
          <Fact label="GSTIN">{t.gstin}</Fact>
          <Fact label="Address">
            <span className="whitespace-pre-wrap">{t.address}</span>
          </Fact>
        </dl>
      </Section>

      <Section
        title="Agreements"
        hint="Every agreement this tenant has had, newest first, with each rent period."
        actions={
          data.can.manage && !ended ? (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add an agreement
            </Button>
          ) : null
        }
      >
        {data.agreements.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.agreements.map((a) => (
              <AgreementCard key={a.id} a={a} data={data} onEdit={() => setEditing(a)} onEnd={() => setEnding(a)} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No agreement has been added yet.</p>
        )}
      </Section>

      <Section
        title="Notes"
        hint="What was noted about this tenant, newest first."
        actions={
          data.can.manage ? (
            <Button size="sm" variant="outline" onClick={() => setNoting(true)}>
              <Plus aria-hidden /> Add a note
            </Button>
          ) : null
        }
      >
        {data.notes.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.notes.map((n) => (
              <li key={n.id} className="flex flex-col gap-1 p-3 text-sm">
                <p className="whitespace-pre-wrap wrap-anywhere">{n.note}</p>
                <p className="text-xs text-muted-foreground">
                  {stamp(n.at)} · {n.by}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No note has been added yet.</p>
        )}
      </Section>

      <Section title="History" hint="Everything that was done for this tenant and their agreements, who did it and when.">
        {data.history.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.history.map((h) => (
              <li key={h.id} className="p-3 text-sm">
                <p className="wrap-anywhere">{h.detail}</p>
                {h.reason ? <p className="text-muted-foreground wrap-anywhere">Reason: {h.reason}</p> : null}
                <p className="text-xs text-muted-foreground">
                  {stamp(h.at)} · {h.by}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing has happened yet.</p>
        )}
      </Section>

      {adding ? <AddAgreementDialog onOpenChange={setAdding} data={data} /> : null}
      {noting ? <NoteDialog tenantId={t.id} onOpenChange={setNoting} /> : null}
      {editing ? <EditAgreementDialog agreement={editing} env={data.uploadEnv} onOpenChange={(o) => !o && setEditing(null)} /> : null}
      {ending ? <EndAgreementDialog agreement={ending} today={data.today} onOpenChange={(o) => !o && setEnding(null)} /> : null}
      {reasonDialog}
    </div>
  );
}
