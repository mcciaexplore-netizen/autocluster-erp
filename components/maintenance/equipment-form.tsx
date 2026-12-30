"use client";

import { FileText, X } from "lucide-react";
import { useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAskReason } from "@/components/common/reason-dialog";
import { Field } from "@/components/forms/field";
import { fieldCls } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { BlobEnv } from "@/lib/files";
import { LIMIT } from "@/lib/maintenance/limits";
import type { DeptOption, FacilityOption, FileRef } from "@/lib/maintenance/views";
import { typedNumber } from "@/lib/quotes/strict-number";

export interface EquipmentValues {
  equipmentId: string;
  name: string;
  deptCode: string;
  makeModel: string;
  serialNo: string;
  location: string;
  purchaseDate: string;
  facilityId: string;
  notes: string;
  photo: FileRef | null;
  needsCalibration: boolean;
  intervalMonths: string;
}

export const EMPTY_EQUIPMENT: EquipmentValues = {
  equipmentId: "",
  name: "",
  deptCode: "",
  makeModel: "",
  serialNo: "",
  location: "",
  purchaseDate: "",
  facilityId: "",
  notes: "",
  photo: null,
  needsCalibration: true,
  intervalMonths: "",
};

/** What the server action takes, from what the form holds. */
export const toInput = (v: EquipmentValues) => ({
  equipmentId: v.equipmentId.trim(),
  name: v.name.trim(),
  deptCode: v.deptCode,
  makeModel: v.makeModel.trim(),
  serialNo: v.serialNo.trim(),
  location: v.location.trim(),
  purchaseDate: v.purchaseDate || null,
  facilityId: v.facilityId || null,
  notes: v.notes.trim(),
  photoFileId: v.photo?.id ?? null,
  needsCalibration: v.needsCalibration,
  intervalMonths: v.intervalMonths.trim() ? typedNumber(v.intervalMonths) : null,
});

/**
 * The machine's details, for adding one and for changing one. `onSave` gets the values (and, when the equipment ID or "calibration needed"
 * changed on an existing machine, the reason asked for first: reports print the ID, so a change is always explained).
 */
export function EquipmentForm({
  initial,
  depts,
  facilities,
  env,
  idPattern,
  nextId,
  defaultInterval,
  existing,
  pending,
  submitLabel,
  onSave,
  onCancel,
}: {
  initial: EquipmentValues;
  depts: DeptOption[];
  facilities: FacilityOption[];
  env: BlobEnv;
  idPattern: string;
  nextId: string | null;
  defaultInterval: number;
  /** Set when changing a machine: its ID and calibration setting as they are now (a change to either asks for a reason). */
  existing?: { equipmentId: string; needsCalibration: boolean };
  pending: boolean;
  submitLabel: string;
  onSave: (v: EquipmentValues, reason: string | null) => void;
  onCancel?: () => void;
}) {
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<Partial<Record<keyof EquipmentValues, string>>>({});
  const [reasonDialog, askReason] = useAskReason();
  const set = <K extends keyof EquipmentValues>(k: K, val: EquipmentValues[K]) => setV((x) => ({ ...x, [k]: val }));
  const facs = facilities.filter((f) => f.deptCode === v.deptCode);

  async function submit() {
    const e: Partial<Record<keyof EquipmentValues, string>> = {};
    if (!v.name.trim()) e.name = "Please write the machine's name.";
    if (!v.deptCode) e.deptCode = "Please choose the department.";
    if (!v.equipmentId.trim() && !existing && !nextId) e.equipmentId = idPattern ? "Please write the equipment ID." : "Please write the equipment ID. (Settings > Maintenance can number them for you.)";
    if (!v.equipmentId.trim() && existing) e.equipmentId = "Please write the equipment ID.";
    if (v.intervalMonths.trim() && !/^\d+$/.test(v.intervalMonths.trim())) e.intervalMonths = "Write a whole number of months, for example 12.";
    setErrors(e);
    if (Object.keys(e).length) return;
    let reason: string | null = null;
    if (existing) {
      const idChanged = v.equipmentId.trim() !== existing.equipmentId;
      const calChanged = v.needsCalibration !== existing.needsCalibration;
      if (idChanged || calChanged) {
        reason = await askReason({
          title: idChanged ? "Why is the equipment ID changed?" : v.needsCalibration ? "Why does this machine need calibration now?" : "Why does this machine need no calibration?",
          description: idChanged ? "Test reports print the equipment ID, so a change is always explained." : "The calibration reminders and the due list follow this setting, so a change is always explained.",
          confirmLabel: "Save the change",
        });
        if (!reason) return;
      }
    }
    onSave(v, reason);
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(ev) => {
        ev.preventDefault();
        void submit();
      }}
      noValidate
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Equipment ID" helper={idPattern && !existing ? `Leave empty to use ${nextId ?? "the next number"}.` : "As printed on the machine and on test reports."} error={errors.equipmentId}>
          {(p) => <input {...p} value={v.equipmentId} onChange={(e) => set("equipmentId", e.target.value)} maxLength={LIMIT.id} placeholder={!existing && nextId ? nextId : ""} className={fieldCls} autoComplete="off" />}
        </Field>
        <Field label="Name" required error={errors.name}>
          {(p) => <input {...p} value={v.name} onChange={(e) => set("name", e.target.value)} maxLength={LIMIT.name} className={fieldCls} autoComplete="off" />}
        </Field>
        <Field label="Department" required error={errors.deptCode}>
          {(p) => (
            <select
              {...p}
              value={v.deptCode}
              onChange={(e) => {
                set("deptCode", e.target.value);
                if (facilities.find((f) => f.id === v.facilityId)?.deptCode !== e.target.value) set("facilityId", "");
              }}
              className={fieldCls}
            >
              <option value="">Choose a department</option>
              {depts.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Make and model" optional>
          {(p) => <input {...p} value={v.makeModel} onChange={(e) => set("makeModel", e.target.value)} maxLength={LIMIT.name} className={fieldCls} autoComplete="off" />}
        </Field>
        <Field label="Serial number" optional>
          {(p) => <input {...p} value={v.serialNo} onChange={(e) => set("serialNo", e.target.value)} maxLength={LIMIT.short} className={fieldCls} autoComplete="off" />}
        </Field>
        <Field label="Location" optional helper="The room or area it stands in.">
          {(p) => <input {...p} value={v.location} onChange={(e) => set("location", e.target.value)} maxLength={LIMIT.short} className={fieldCls} autoComplete="off" />}
        </Field>
        <Field label="Purchase date" optional>
          {(p) => <input {...p} type="date" value={v.purchaseDate} onChange={(e) => set("purchaseDate", e.target.value)} className={fieldCls} />}
        </Field>
        <Field label="Rate-card facility" optional helper="Links this machine to the facility quotations are priced from. The hourly rate stays in the rate card.">
          {(p) => (
            <select {...p} value={v.facilityId} onChange={(e) => set("facilityId", e.target.value)} className={fieldCls} disabled={!v.deptCode}>
              <option value="">{v.deptCode ? "Not linked" : "Choose the department first"}</option>
              {facs.map((f) => (
                <option key={f.id} value={f.id} disabled={!!f.takenBy}>
                  {f.name}
                  {f.takenBy ? ` (already machine ${f.takenBy})` : ""}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>

      <fieldset className="rounded-xl border p-3">
        <legend className="px-1 text-base font-medium">Calibration</legend>
        <label className="flex min-h-11 items-center gap-3 text-base">
          <input type="checkbox" checked={v.needsCalibration} onChange={(e) => set("needsCalibration", e.target.checked)} className="size-5 accent-primary" />
          This machine needs calibration
        </label>
        {v.needsCalibration ? (
          <Field label="Calibration every (months)" optional helper={`Empty means ${defaultInterval} months, the setting in Settings > Maintenance.`} error={errors.intervalMonths} className="mt-2 max-w-xs">
            {(p) => <input {...p} inputMode="numeric" value={v.intervalMonths} onChange={(e) => set("intervalMonths", e.target.value)} className={fieldCls} placeholder={String(defaultInterval)} />}
          </Field>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">Such a machine is never shown as due or overdue.</p>
        )}
      </fieldset>

      <Field label="Notes" optional>
        {(p) => <Textarea {...p} value={v.notes} onChange={(e) => set("notes", e.target.value)} maxLength={LIMIT.text} rows={3} />}
      </Field>

      <div className="flex flex-col gap-2">
        <span className="text-base font-medium">
          Photo or document <span className="font-normal text-muted-foreground">(optional)</span>
        </span>
        {v.photo ? (
          <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{v.photo.name}</span>
            <button type="button" aria-label="Remove the file" onClick={() => set("photo", null)} className="text-muted-foreground hover:text-foreground">
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ) : null}
        <FileDropzone env={env} multiple={false} id="machine-photo" onUploaded={(f) => f[0] && set("photo", { id: f[0].id, name: f[0].name })} hint="A photo, a drawing or a PDF up to 50 MB." />
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        {onCancel ? (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
      </div>
      {reasonDialog}
    </form>
  );
}
