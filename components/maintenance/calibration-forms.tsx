"use client";

import { FileText, X } from "lucide-react";
import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { Field } from "@/components/forms/field";
import { FormDialog, fieldCls, useAct } from "@/components/projects/ui";
import { Textarea } from "@/components/ui/textarea";
import { recordCalibrationAction, setManualDueAction } from "@/lib/actions/maintenance-calibration";
import { formatDate } from "@/lib/format";
import type { BlobEnv } from "@/lib/files";
import { dueAfter, isIsoDate } from "@/lib/maintenance/calibration";
import { LIMIT } from "@/lib/maintenance/limits";
import type { FileRef, VendorOption } from "@/lib/maintenance/views";

/** Record a calibration: the date, the agency, the certificate, and the next due date (worked out, or typed with a reason). */
export function RecordCalibrationDialog({
  open,
  onOpenChange,
  machine,
  vendors,
  env,
  today,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  machine: { id: string; equipmentId: string; interval: number };
  vendors: VendorOption[];
  env: BlobEnv;
  today: string;
}) {
  const { pending, run } = useAct();
  const [calibratedOn, setCalibratedOn] = useState(today);
  const [vendorId, setVendorId] = useState("");
  const [agencyName, setAgencyName] = useState("");
  const [certificateNo, setCertificateNo] = useState("");
  const [nablRef, setNablRef] = useState("");
  const [file, setFile] = useState<FileRef | null>(null);
  const [notes, setNotes] = useState("");
  const [own, setOwn] = useState(false);
  const [dueOn, setDueOn] = useState("");
  const [dueReason, setDueReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const worked = isIsoDate(calibratedOn) ? dueAfter(calibratedOn, machine.interval) : "";

  function save() {
    if (!isIsoDate(calibratedOn)) return setError("Please choose the date the machine was calibrated.");
    if (calibratedOn > today) return setError("The calibration date cannot be in the future.");
    if (own && !isIsoDate(dueOn)) return setError("Please choose the next due date.");
    setError(null);
    run(
      () =>
        recordCalibrationAction(machine.id, {
          calibratedOn,
          nextDueOn: own && dueOn !== worked ? dueOn : null,
          dueReason: own && dueOn !== worked ? dueReason : null,
          agencyVendorId: vendorId || null,
          agencyName: vendorId ? "" : agencyName.trim(),
          certificateNo: certificateNo.trim(),
          nablRef: nablRef.trim(),
          certificateFileId: file?.id ?? null,
          notes: notes.trim(),
        }),
      "Calibration recorded",
      () => onOpenChange(false),
    );
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Record a calibration of ${machine.equipmentId}`}
      description="A new calibration is added to the history; nothing earlier is changed. Keep the certificate with it."
      submitLabel="Record the calibration"
      pending={pending}
      onSubmit={save}
      wide
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Calibrated on" required>
          {(p) => <input {...p} type="date" max={today} value={calibratedOn} onChange={(e) => setCalibratedOn(e.target.value)} className={fieldCls} />}
        </Field>
        <Field label="Agency" optional helper="Choose from the vendor list, or type the name below.">
          {(p) => (
            <select {...p} value={vendorId} onChange={(e) => setVendorId(e.target.value)} className={fieldCls}>
              <option value="">Typed below</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {!vendorId ? (
          <Field label="Agency name" optional>
            {(p) => <input {...p} value={agencyName} onChange={(e) => setAgencyName(e.target.value)} maxLength={LIMIT.name} className={fieldCls} autoComplete="off" />}
          </Field>
        ) : null}
        <Field label="Certificate number" optional>
          {(p) => <input {...p} value={certificateNo} onChange={(e) => setCertificateNo(e.target.value)} maxLength={LIMIT.id} className={fieldCls} autoComplete="off" />}
        </Field>
        <Field label="NABL reference" optional>
          {(p) => <input {...p} value={nablRef} onChange={(e) => setNablRef(e.target.value)} maxLength={LIMIT.name} className={fieldCls} autoComplete="off" />}
        </Field>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-base font-medium">
          Certificate <span className="font-normal text-muted-foreground">(PDF or picture, optional)</span>
        </span>
        {file ? (
          <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{file.name}</span>
            <button type="button" aria-label="Remove the certificate" onClick={() => setFile(null)} className="text-muted-foreground hover:text-foreground">
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ) : null}
        <FileDropzone env={env} multiple={false} id="calibration-certificate" onUploaded={(f) => f[0] && setFile({ id: f[0].id, name: f[0].name })} hint="A PDF or a picture of the certificate, up to 50 MB." />
      </div>

      <fieldset className="rounded-xl border p-3">
        <legend className="px-1 text-base font-medium">Next calibration due</legend>
        <p className="text-base">
          {worked ? (
            <>
              <strong>{formatDate(worked)}</strong>, {machine.interval} {machine.interval === 1 ? "month" : "months"} after the calibration.
            </>
          ) : (
            "Choose the calibration date first."
          )}
        </p>
        <label className="mt-1 flex min-h-11 items-center gap-3 text-base">
          <input
            type="checkbox"
            checked={own}
            onChange={(e) => {
              setOwn(e.target.checked);
              if (e.target.checked && !dueOn) setDueOn(worked);
            }}
            className="size-5 accent-primary"
          />
          The certificate gives a different due date
        </label>
        {own ? (
          <div className="mt-2 grid gap-4 sm:grid-cols-2">
            <Field label="Due on" required>
              {(p) => <input {...p} type="date" min={calibratedOn} value={dueOn} onChange={(e) => setDueOn(e.target.value)} className={fieldCls} />}
            </Field>
            <Field label="Why a different date?" required helper="At least 5 letters. It is kept with the calibration.">
              {(p) => <input {...p} value={dueReason} onChange={(e) => setDueReason(e.target.value)} maxLength={LIMIT.reason} className={fieldCls} autoComplete="off" />}
            </Field>
          </div>
        ) : null}
      </fieldset>

      <Field label="Notes" optional>
        {(p) => <Textarea {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={LIMIT.text} rows={2} />}
      </Field>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
  );
}

/** Type the due date by hand (for a machine whose certificate is not at hand, or a date ACDRI's own schedule gives). */
export function SetDueDialog({ open, onOpenChange, machine }: { open: boolean; onOpenChange: (o: boolean) => void; machine: { id: string; equipmentId: string; nextDueOn: string | null } }) {
  const { pending, run } = useAct();
  const [dueOn, setDueOn] = useState(machine.nextDueOn ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Set the due date of ${machine.equipmentId}`}
      description="Use this when the date comes from somewhere other than a calibration you are recording now. The next calibration you record works the date out again."
      submitLabel="Set the due date"
      pending={pending}
      onSubmit={() => {
        if (!isIsoDate(dueOn)) return setError("Please choose the due date.");
        setError(null);
        run(
          () => setManualDueAction(machine.id, dueOn, reason),
          "Due date set",
          () => onOpenChange(false),
        );
      }}
    >
      <Field label="Calibration due on" required>
        {(p) => <input {...p} type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} className={fieldCls} />}
      </Field>
      <Field label="Why is it set by hand?" required helper="At least 5 letters. It is kept in History.">
        {(p) => <input {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={LIMIT.reason} className={fieldCls} autoComplete="off" />}
      </Field>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
  );
}
