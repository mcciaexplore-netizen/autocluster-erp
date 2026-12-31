"use client";

import { ExternalLink, Plus, Wrench } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { Field } from "@/components/forms/field";
import { FormDialog, Tag, fieldCls, stamp, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cancelOwnAdminRequestAction, raiseAdminRequestAction, updateAdminRequestAction } from "@/lib/actions/admin-requests";
import { ADM_LIMIT } from "@/lib/admin/rules";
import type { RequestRowView, RequestsPageData } from "@/lib/admin/request-views";
import { nextStatuses, REQUEST_TITLE_MAX, STATUS_LABEL, type RequestStatus } from "@/lib/admin/requests";
import type { FileRef } from "@/lib/admin/views";
import { formatDate } from "@/lib/format";
import { AdminFileField } from "./file-field";

const STATUS_TONE: Record<RequestStatus, "late" | "hold" | "ok" | "cancelled"> = { OPEN: "late", IN_PROGRESS: "hold", DONE: "ok", CANCELLED: "cancelled" };
const fileLink = "inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

function RaiseDialog({ data, onOpenChange }: { data: RequestsPageData; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [categoryId, setCategoryId] = useState("");
  const [placeId, setPlaceId] = useState("");
  const [whereText, setWhereText] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<FileRef | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title="Raise a request to the Admin department"
      description="For the building: a tap, a light, a lock, cleaning. For a machine, use Maintenance instead."
      submitLabel="Send the request"
      pending={pending}
      onSubmit={() => {
        if (!categoryId) return setError("Please choose the category.");
        if (title.trim().length < 3) return setError("Please say in a few words what the request is about.");
        setError(null);
        run(() => raiseAdminRequestAction({ categoryId, placeId: placeId || null, whereText, title, description, fileId: file?.id ?? null }), "Request sent to Admin", () => onOpenChange(false));
      }}
    >
      <Field label="Category" required>
        {(p) => (
          <select {...p} className={fieldCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Choose the category…</option>
            {data.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="What is it about?" required>
        {(p) => <input {...p} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={REQUEST_TITLE_MAX} className={fieldCls} autoComplete="off" />}
      </Field>
      {data.places.length ? (
        <Field label="Place" optional>
          {(p) => (
            <select {...p} className={fieldCls} value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
              <option value="">Not listed</option>
              {data.places.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : null}
      <Field label="Where exactly" optional helper="For example: second floor, near the lift.">
        {(p) => <input {...p} value={whereText} onChange={(e) => setWhereText(e.target.value)} maxLength={ADM_LIMIT.short} className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Details" optional>
        {(p) => <Textarea {...p} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={ADM_LIMIT.text} rows={3} />}
      </Field>
      <AdminFileField env={data.uploadEnv} file={file} setFile={setFile} id="request-file-new" label="A photo" hint="A picture or a PDF, up to 50 MB." />
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
  );
}

const ACTION_LABEL: Record<string, string> = { IN_PROGRESS: "Work has started (In progress)", DONE: "It is done", CANCELLED: "Cancel the request", UPDATE: "Add an update (stays In progress)" };

/** The Admin department updates a request: start it, add an update, mark it done (with what was done and the date) or cancel it (with a reason). */
function UpdateDialog({ data, row, onOpenChange }: { data: RequestsPageData; row: RequestRowView; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const choices = row.status === "IN_PROGRESS" ? ["UPDATE", ...nextStatuses(row.status)] : nextStatuses(row.status);
  const [choice, setChoice] = useState(choices[0] ?? "");
  const [note, setNote] = useState("");
  const [doneOn, setDoneOn] = useState(data.today);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const status = choice === "UPDATE" ? "IN_PROGRESS" : choice;
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={`${row.code}: update the request`}
      description={row.title}
      submitLabel="Save"
      pending={pending}
      onSubmit={() => {
        if (status === "DONE" && note.trim().length < 5) return setError("Please write what was done (the action taken) before marking it done.");
        if (status === "DONE" && !doneOn) return setError("Please choose the date it was done.");
        if (status === "CANCELLED" && reason.trim().length < 5) return setError("Please write why it is cancelled (at least a few words).");
        if (choice === "UPDATE" && !note.trim()) return setError("Please write the update.");
        setError(null);
        run(() => updateAdminRequestAction(row.id, { status, actionTaken: note, doneOn: status === "DONE" ? doneOn : "" }, reason), "Request updated", () => onOpenChange(false));
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-base font-medium">What happened?</legend>
        {choices.map((c) => (
          <label key={c} className="flex items-center gap-3 rounded-xl border p-3">
            <input type="radio" name="request-action" checked={choice === c} onChange={() => setChoice(c)} className="size-5" />
            <span className="font-medium">{ACTION_LABEL[c]}</span>
          </label>
        ))}
      </fieldset>
      {status !== "CANCELLED" ? (
        <Field label={status === "DONE" ? "Action taken" : "Note"} required={status === "DONE" || choice === "UPDATE"} optional={status !== "DONE" && choice !== "UPDATE"} helper={status === "DONE" ? "What was done to solve it." : undefined}>
          {(p) => <Textarea {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={ADM_LIMIT.text} rows={3} />}
        </Field>
      ) : null}
      {status === "DONE" ? (
        <Field label="Date it was done" required helper="It cannot be in the future.">
          {(p) => <input {...p} type="date" value={doneOn} max={data.today} onChange={(e) => setDoneOn(e.target.value)} className={fieldCls} />}
        </Field>
      ) : null}
      {status === "CANCELLED" ? (
        <Field label="Why is it cancelled?" required helper="Kept in History. The person who raised it is told.">
          {(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={ADM_LIMIT.reason} rows={2} />}
        </Field>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
  );
}

/** A person cancels a request of their own that nobody has started on yet. */
function CancelOwnDialog({ row, onOpenChange }: { row: RequestRowView; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={`Cancel ${row.code}?`}
      description={row.title}
      submitLabel="Cancel the request"
      pending={pending}
      onSubmit={() => {
        if (reason.trim().length < 5) return setError("Please write why you are cancelling it (at least a few words).");
        setError(null);
        run(() => cancelOwnAdminRequestAction(row.id, reason), "Request cancelled", () => onOpenChange(false));
      }}
    >
      <Field label="Why are you cancelling it?" required>
        {(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={ADM_LIMIT.reason} rows={2} />}
      </Field>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
  );
}

type Show = "active" | "all" | "DONE" | "CANCELLED";

/** The maintenance requests: raise one, and (for the Admin department) work through them. A person who only raises sees their own. */
export function RequestsView({ data }: { data: RequestsPageData }) {
  const [dialog, setDialog] = useState<{ kind: "raise" } | { kind: "update" | "cancel"; row: RequestRowView } | null>(null);
  const [show, setShow] = useState<Show>("active");
  const shown = data.rows.filter((r) => (show === "all" ? true : show === "active" ? r.status === "OPEN" || r.status === "IN_PROGRESS" : r.status === show));
  const chips: { key: Show; label: string; n: number }[] = [
    { key: "active", label: "Open and in progress", n: data.counts.open + data.counts.inProgress },
    { key: "DONE", label: "Done", n: data.counts.done },
    { key: "CANCELLED", label: "Cancelled", n: data.counts.cancelled },
    { key: "all", label: "All", n: data.rows.length },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={show === c.key}
              onClick={() => setShow(c.key)}
              className={`inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-base font-medium ${show === c.key ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary hover:text-foreground"}`}
            >
              {c.label} <span className="tabular-nums">{c.n}</span>
            </button>
          ))}
        </div>
        {data.canRaise ? (
          <Button type="button" disabled={!data.categories.length} onClick={() => setDialog({ kind: "raise" })}>
            <Plus aria-hidden /> Raise a request
          </Button>
        ) : null}
      </div>
      {!data.categories.length ? <p className="text-sm text-muted-foreground">No category is set up yet, so a request cannot be raised. Whoever looks after Settings &gt; Admin adds the categories there.</p> : null}
      {!data.handler ? <p className="text-sm text-muted-foreground">You see the requests you raised. The Admin department sees all of them and updates them as the work is done.</p> : null}
      {shown.length ? (
        <ul className="flex flex-col gap-3">
          {shown.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 rounded-2xl border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm text-muted-foreground">
                    {r.code} · {r.category}
                    {r.place ? ` · ${r.place}` : ""}
                  </p>
                  <h2 className="text-lg font-semibold wrap-anywhere">{r.title}</h2>
                </div>
                <Tag tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Tag>
              </div>
              <p className="text-sm text-muted-foreground wrap-anywhere">
                Raised by {r.raisedByName || "someone"} on {formatDate(r.raisedAt)}
                {r.whereText ? ` · ${r.whereText}` : ""}
              </p>
              {r.description ? <p className="whitespace-pre-wrap text-sm wrap-anywhere">{r.description}</p> : null}
              {r.file ? (
                <a href={`/api/files/${r.file.id}`} target="_blank" rel="noopener" className={fileLink}>
                  <ExternalLink className="size-4 shrink-0" aria-hidden /> {r.file.name}
                </a>
              ) : null}
              {r.actionTaken ? (
                <p className="rounded-lg bg-secondary p-2 text-sm wrap-anywhere">
                  <strong>Action taken{r.doneOn ? `, done on ${formatDate(r.doneOn)}` : ""}:</strong> {r.actionTaken}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {data.handler && nextStatuses(r.status).length ? (
                  <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "update", row: r })}>
                    <Wrench aria-hidden /> Update
                  </Button>
                ) : null}
                {!data.handler && r.mine && r.status === "OPEN" ? (
                  <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "cancel", row: r })}>
                    Cancel my request
                  </Button>
                ) : null}
              </div>
              {r.history.length > 1 ? (
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted-foreground">History</summary>
                  <ul className="mt-1 flex flex-col divide-y rounded-lg border">
                    {r.history.map((h) => (
                      <li key={h.id} className="p-2">
                        <p className="wrap-anywhere">{h.detail}</p>
                        {h.reason ? <p className="wrap-anywhere text-muted-foreground">Reason: {h.reason}</p> : null}
                        <p className="text-xs text-muted-foreground">
                          {stamp(h.at)} · {h.by}
                        </p>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={Wrench}
          title={data.rows.length ? "Nothing here" : data.handler ? "No request yet" : "You have not raised a request"}
          description={data.rows.length ? "Choose another filter above to see the rest." : data.canRaise ? "Use the button above to raise one." : undefined}
        />
      )}
      {dialog?.kind === "raise" ? <RaiseDialog data={data} onOpenChange={(o) => !o && setDialog(null)} /> : null}
      {dialog?.kind === "update" ? <UpdateDialog key={dialog.row.id} data={data} row={dialog.row} onOpenChange={(o) => !o && setDialog(null)} /> : null}
      {dialog?.kind === "cancel" ? <CancelOwnDialog key={dialog.row.id} row={dialog.row} onOpenChange={(o) => !o && setDialog(null)} /> : null}
    </div>
  );
}
