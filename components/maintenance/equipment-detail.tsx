"use client";

import { ExternalLink, FileText, Pencil } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useAskReason } from "@/components/common/reason-dialog";
import { stamp, Tag, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { voidCalibrationAction } from "@/lib/actions/maintenance-calibration";
import { reinstateEquipmentAction, retireEquipmentAction, updateEquipmentAction } from "@/lib/actions/maintenance-equipment";
import { formatDate } from "@/lib/format";
import type { EquipmentDetailView } from "@/lib/maintenance/views";
import { RecordCalibrationDialog, SetDueDialog } from "./calibration-forms";
import { EquipmentForm, toInput, type EquipmentValues } from "./equipment-form";
import { MachineUpkeep } from "./machine-upkeep";
import { CalTag, Fact, Section, StatusTag } from "./ui";

const fileLink = "inline-flex items-center gap-1.5 font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

export function EquipmentDetail({ data, openCalibration = false }: { data: EquipmentDetailView; openCalibration?: boolean }) {
  const m = data.machine;
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [editing, setEditing] = useState(false);
  const retired = m.status === "RETIRED";
  const canRecord = data.can.calibrate && m.needsCalibration && !retired;
  const [recording, setRecording] = useState(openCalibration && canRecord);
  const [settingDue, setSettingDue] = useState(false);

  const values: EquipmentValues = {
    equipmentId: m.equipmentId,
    name: m.name,
    deptCode: m.deptCode,
    makeModel: m.makeModel,
    serialNo: m.serialNo,
    location: m.location,
    purchaseDate: m.purchaseDate ?? "",
    facilityId: m.facilityId ?? "",
    notes: m.notes,
    photo: m.photo,
    needsCalibration: m.needsCalibration,
    intervalMonths: m.intervalMonths != null ? String(m.intervalMonths) : "",
  };

  async function retire() {
    const reason = await askReason({ title: `Retire ${m.equipmentId}?`, description: "A retired machine stays in the register with its history and certificates; it is no longer used or reminded about. You can bring it back later.", confirmLabel: "Retire the machine" });
    if (reason) run(() => retireEquipmentAction(m.id, reason), "Machine retired");
  }
  async function voidIt(id: string, on: string) {
    const reason = await askReason({
      title: `Void the calibration of ${formatDate(on)}?`,
      description: "A wrong entry is voided, never deleted: it stays in the history with your reason. The machine's dates go back to the calibration before it.",
      confirmLabel: "Void the calibration",
    });
    if (reason) run(() => voidCalibrationAction(id, reason), "Calibration voided");
  }
  async function reinstate() {
    const reason = await askReason({ title: `Bring ${m.equipmentId} back?`, description: "The machine goes back into the register as in service, and its dates are checked again.", confirmLabel: "Bring it back" });
    if (reason) run(() => reinstateEquipmentAction(m.id, reason), "Machine brought back");
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/maintenance/machines" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
          ← All machines
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold wrap-anywhere">{m.equipmentId}</h1>
            <p className="text-lg wrap-anywhere">{m.name}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <StatusTag status={m.status} />
              <CalTag cal={data.cal} />
              {data.openRequests ? (
                <Link href={`/maintenance/requests?machine=${m.id}`} className="text-sm font-medium text-primary underline-offset-2 hover:underline">
                  {data.openRequests} open {data.openRequests === 1 ? "request" : "requests"}
                </Link>
              ) : null}
            </div>
          </div>
          {data.can.edit ? (
            <div className="flex flex-wrap gap-2">
              {!retired ? (
                <Button variant="outline" onClick={() => setEditing(true)}>
                  <Pencil aria-hidden /> Change details
                </Button>
              ) : null}
              {retired ? (
                <Button variant="outline" disabled={pending} onClick={() => void reinstate()}>
                  Bring back
                </Button>
              ) : (
                <Button variant="outline" disabled={pending} onClick={() => void retire()}>
                  Retire
                </Button>
              )}
            </div>
          ) : null}
        </div>
        {retired && m.retired ? (
          <p className="mt-3 rounded-xl border border-neutral-300 bg-neutral-100 p-3 text-sm wrap-anywhere">
            Retired on {formatDate(m.retired.at)} by {m.retired.by}. Reason: {m.retired.reason}
          </p>
        ) : null}
      </div>

      <Section title="Details">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label="Department">{m.deptName}</Fact>
          <Fact label="Make and model">{m.makeModel}</Fact>
          <Fact label="Serial number">{m.serialNo}</Fact>
          <Fact label="Location">{m.location}</Fact>
          <Fact label="Purchase date">{m.purchaseDate ? formatDate(m.purchaseDate) : ""}</Fact>
          <Fact label="Rate-card facility">{m.facilityName}</Fact>
          <Fact label="Notes">{m.notes}</Fact>
          <Fact label="Photo or document">
            {m.photo ? (
              <a href={`/api/files/${m.photo.id}`} target="_blank" rel="noopener" className={fileLink}>
                <FileText className="size-4 shrink-0" aria-hidden /> {m.photo.name}
              </a>
            ) : null}
          </Fact>
        </dl>
      </Section>

      <Section title="Calibration" hint={m.needsCalibration ? undefined : "This machine needs no calibration."}>
        {m.needsCalibration ? (
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            <Fact label="Last calibrated">{m.lastCalibratedOn ? formatDate(m.lastCalibratedOn) : ""}</Fact>
            <Fact label="Next due">
              {m.nextDueOn ? formatDate(m.nextDueOn) : ""}
              {m.dueManual && m.nextDueOn ? <span className="block text-sm text-muted-foreground">Set by hand: {m.dueReason}</span> : null}
            </Fact>
            <Fact label="Every">
              {data.effectiveInterval} months{m.intervalMonths == null ? <span className="block text-sm text-muted-foreground">The setting in Settings &gt; Maintenance</span> : null}
            </Fact>
            <Fact label="State">
              <CalTag cal={data.cal} />
            </Fact>
          </dl>
        ) : null}

        {canRecord ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => setRecording(true)}>Record a calibration</Button>
            <Button variant="outline" onClick={() => setSettingDue(true)}>
              Set the due date by hand
            </Button>
          </div>
        ) : null}
        <h3 className="mt-4 mb-2 text-base font-semibold">Calibration history</h3>
        {data.calibrations.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.calibrations.map((c) => (
              <li key={c.id} className="flex flex-col gap-1 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={c.voided ? "font-medium line-through" : "font-medium"}>Calibrated {formatDate(c.calibratedOn)}</span>
                  <span className="text-muted-foreground">next due {formatDate(c.nextDueOn)}</span>
                  {c.dueManual ? <Tag tone="info">Due date set by hand</Tag> : null}
                  {c.voided ? <Tag tone="cancelled">Voided</Tag> : null}
                </div>
                <p className="text-muted-foreground wrap-anywhere">
                  {[c.agencyName, c.certificateNo ? `Certificate ${c.certificateNo}` : "", c.nablRef ? `NABL ${c.nablRef}` : ""].filter(Boolean).join(" · ") || "No agency or certificate number written"}
                </p>
                {c.dueManual && c.dueReason ? <p className="text-muted-foreground wrap-anywhere">Why the due date was typed: {c.dueReason}</p> : null}
                {c.certificate ? (
                  <a href={`/api/files/${c.certificate.id}`} target="_blank" rel="noopener" className={fileLink}>
                    <ExternalLink className="size-4 shrink-0" aria-hidden /> {c.certificate.name}
                  </a>
                ) : null}
                {c.notes ? <p className="wrap-anywhere">{c.notes}</p> : null}
                {data.can.calibrate && !c.voided && !retired ? (
                  <div>
                    <Button size="sm" variant="outline" disabled={pending} onClick={() => void voidIt(c.id, c.calibratedOn)}>
                      Void this entry
                    </Button>
                  </div>
                ) : null}
                {c.voided ? (
                  <p className="text-red-800 wrap-anywhere">
                    Voided {stamp(c.voided.at)} by {c.voided.by}. Reason: {c.voided.reason}
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Recorded {stamp(c.at)} by {c.by}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No calibration has been recorded yet.</p>
        )}
      </Section>

      <MachineUpkeep data={data} />

      <Section title="History" hint="Everything that was done to this machine, who did it and when.">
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
          <p className="text-sm text-muted-foreground">Nothing yet.</p>
        )}
      </Section>

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Change {m.equipmentId}</DialogTitle>
            <DialogDescription>Change the details of this machine. Calibrations are recorded separately, so their history is kept.</DialogDescription>
          </DialogHeader>
          <EquipmentForm
            initial={values}
            depts={data.depts}
            facilities={data.facilities}
            env={data.uploadEnv}
            idPattern={data.idPattern}
            nextId={null}
            defaultInterval={data.defaultInterval}
            existing={{ equipmentId: m.equipmentId, needsCalibration: m.needsCalibration }}
            pending={pending}
            submitLabel="Save changes"
            onCancel={() => setEditing(false)}
            onSave={(v, reason) =>
              run(
                () => updateEquipmentAction(m.id, toInput(v), reason),
                "Saved",
                () => setEditing(false),
              )
            }
          />
        </DialogContent>
      </Dialog>
      {recording ? (
        <RecordCalibrationDialog open onOpenChange={setRecording} machine={{ id: m.id, equipmentId: m.equipmentId, interval: data.effectiveInterval }} vendors={data.vendors} env={data.uploadEnv} today={data.today} />
      ) : null}
      {settingDue ? <SetDueDialog open onOpenChange={setSettingDue} machine={{ id: m.id, equipmentId: m.equipmentId, nextDueOn: m.nextDueOn }} /> : null}
      {reasonDialog}
    </div>
  );
}
