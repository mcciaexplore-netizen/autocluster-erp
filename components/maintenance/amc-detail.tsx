"use client";

import { ExternalLink, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useAskReason } from "@/components/common/reason-dialog";
import { FileDropzone } from "@/components/common/file-dropzone";
import { Field } from "@/components/forms/field";
import { FormDialog, fieldCls, stamp, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { addAmcVisitAction, cancelAmcAction } from "@/lib/actions/maintenance-amc";
import type { BlobEnv } from "@/lib/files";
import { formatDate, money } from "@/lib/format";
import { isIsoDate } from "@/lib/maintenance/calibration";
import { LIMIT } from "@/lib/maintenance/limits";
import { AMC_FREQUENCY_LABEL, type AmcFrequency } from "@/lib/maintenance/states";
import type { AmcDetailView, FileRef } from "@/lib/maintenance/views";
import { AmcTag, Fact, Section, StatusTag } from "./ui";

const fileLink = "inline-flex items-center gap-1.5 font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

function VisitDialog({ open, onOpenChange, amc, env, today }: { open: boolean; onOpenChange: (o: boolean) => void; amc: { id: string; startsOn: string; endsOn: string }; env: BlobEnv; today: string }) {
  const { pending, run } = useAct();
  const [visitedOn, setVisitedOn] = useState(today < amc.startsOn ? amc.startsOn : today > amc.endsOn ? amc.endsOn : today);
  const [done, setDone] = useState("");
  const [file, setFile] = useState<FileRef | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Record a visit"
      description="Write the date of the vendor's visit, what was done, and keep the visit report with it."
      submitLabel="Record the visit"
      pending={pending}
      onSubmit={() => {
        if (!isIsoDate(visitedOn)) return setError("Please choose the date of the visit.");
        if (done.trim().length < 5) return setError("Please write what was done at the visit (at least 5 letters).");
        setError(null);
        run(
          () => addAmcVisitAction(amc.id, { visitedOn, done: done.trim(), reportFileId: file?.id ?? null }),
          "Visit recorded",
          () => onOpenChange(false),
        );
      }}
    >
      <Field label="Visited on" required helper={`Within the contract: ${formatDate(amc.startsOn)} to ${formatDate(amc.endsOn)}.`}>
        {(p) => <input {...p} type="date" min={amc.startsOn} max={today < amc.endsOn ? today : amc.endsOn} value={visitedOn} onChange={(e) => setVisitedOn(e.target.value)} className={fieldCls} />}
      </Field>
      <Field label="What was done" required>
        {(p) => <Textarea {...p} value={done} onChange={(e) => setDone(e.target.value)} maxLength={LIMIT.text} rows={4} />}
      </Field>
      <div className="flex flex-col gap-2">
        <span className="text-base font-medium">
          Visit report <span className="font-normal text-muted-foreground">(PDF or picture, optional)</span>
        </span>
        {file ? (
          <p className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
            <span className="min-w-0 flex-1 truncate">{file.name}</span>
            <button type="button" onClick={() => setFile(null)} className="text-muted-foreground hover:text-foreground">
              Remove
            </button>
          </p>
        ) : null}
        <FileDropzone env={env} multiple={false} id="amc-visit-report" onUploaded={(f) => f[0] && setFile({ id: f[0].id, name: f[0].name })} hint="A PDF or a picture of the report, up to 50 MB." />
      </div>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
  );
}

/** One AMC contract: what it covers, the visits, and History. The amount, notes and files only show for those who may change AMCs. */
export function AmcDetail({ data }: { data: AmcDetailView }) {
  const a = data.amc;
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [visiting, setVisiting] = useState(false);
  const cancelled = a.status === "CANCELLED";
  const depts = [...new Map(data.machines.map((m) => [m.deptCode, m.deptName])).values()];

  async function cancel() {
    const reason = await askReason({ title: "Cancel this contract?", description: "The contract stays in the list as Cancelled, with its visits and your reason. Nothing is deleted.", confirmLabel: "Cancel the contract" });
    if (reason) run(() => cancelAmcAction(a.id, reason), "Contract cancelled");
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/maintenance/amcs" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
          ← All contracts
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold wrap-anywhere">{a.vendorName}</h1>
            {a.contractNo ? <p className="text-lg wrap-anywhere">Contract {a.contractNo}</p> : null}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <AmcTag st={data.st} />
            </div>
          </div>
          {data.can.manage && !cancelled ? (
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <Link href={`/maintenance/amcs/${a.id}/edit`}>
                  <Pencil aria-hidden /> Change the contract
                </Link>
              </Button>
              <Button variant="outline" disabled={pending} onClick={() => void cancel()}>
                Cancel the contract
              </Button>
            </div>
          ) : null}
        </div>
        {cancelled ? <p className="mt-3 rounded-xl border border-neutral-300 bg-neutral-100 p-3 text-sm wrap-anywhere">Cancelled. Reason: {a.cancelReason}</p> : null}
      </div>

      <Section title="The contract">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label="Vendor">{a.vendorName}</Fact>
          <Fact label="Phone">{a.vendorPhone ?? ""}</Fact>
          <Fact label="Email">{a.vendorEmail ?? ""}</Fact>
          <Fact label="Period">
            {formatDate(a.startsOn)} to {formatDate(a.endsOn)}
          </Fact>
          <Fact label="Visits">{AMC_FREQUENCY_LABEL[a.frequency as AmcFrequency] ?? a.frequency}</Fact>
          <Fact label="Location">{a.location}</Fact>
          <Fact label="Departments covered">{depts.join(", ")}</Fact>
          {data.can.manage ? <Fact label="Amount">{a.amount ? money(a.amount) : ""}</Fact> : null}
          {data.can.manage ? (
            <Fact label="Contract file">
              {a.contract ? (
                <a href={`/api/files/${a.contract.id}`} target="_blank" rel="noopener" className={fileLink}>
                  <ExternalLink className="size-4 shrink-0" aria-hidden /> {a.contract.name}
                </a>
              ) : null}
            </Fact>
          ) : null}
        </dl>
        {data.can.manage && a.notes ? <p className="mt-3 whitespace-pre-wrap wrap-anywhere">{a.notes}</p> : null}
      </Section>

      <Section title="Machines covered" hint={`${data.machines.length} ${data.machines.length === 1 ? "machine" : "machines"}`}>
        {data.machines.length ? (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {data.machines.map((m) => (
              <li key={m.id} className="rounded-xl border p-3 text-sm">
                <Link href={`/maintenance/machines/${m.id}`} className="block">
                  <span className="font-medium text-primary wrap-anywhere">{m.equipmentId}</span>
                  <span className="block wrap-anywhere">{m.name}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5 text-muted-foreground">
                    {m.deptName}
                    <StatusTag status={m.status as never} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No machine.</p>
        )}
      </Section>

      <Section
        title="Visits"
        hint="Each visit the vendor made, with what was done."
        actions={
          data.can.manage && !cancelled ? (
            <Button size="sm" variant="outline" onClick={() => setVisiting(true)}>
              <Plus aria-hidden /> Record a visit
            </Button>
          ) : null
        }
      >
        {data.visits.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.visits.map((v) => (
              <li key={v.id} className="flex flex-col gap-1 p-3 text-sm">
                <p className="font-medium">{formatDate(v.visitedOn)}</p>
                <p className="whitespace-pre-wrap wrap-anywhere">{v.done}</p>
                {v.report ? (
                  <a href={`/api/files/${v.report.id}`} target="_blank" rel="noopener" className={fileLink}>
                    <ExternalLink className="size-4 shrink-0" aria-hidden /> {v.report.name}
                  </a>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Recorded {stamp(v.at)} by {v.by}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No visit has been recorded yet.</p>
        )}
      </Section>

      {data.vendorContracts.length ? (
        <Section title={`Other contracts with ${a.vendorName}`} hint="The contracts this vendor has had before, or has now, newest first.">
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.vendorContracts.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-3 text-sm">
                <Link href={`/maintenance/amcs/${c.id}`} className="min-w-0 font-medium text-primary wrap-anywhere">
                  {c.contractNo || "Contract"} · {formatDate(c.startsOn)} to {formatDate(c.endsOn)}
                </Link>
                <span className="text-muted-foreground">
                  {AMC_FREQUENCY_LABEL[c.frequency as AmcFrequency] ?? c.frequency} · {c.machines} {c.machines === 1 ? "machine" : "machines"}
                  {c.location ? ` · ${c.location}` : ""}
                </span>
                <span className="flex items-center gap-2">
                  <AmcTag st={c.st} />
                  {c.amount ? <span className="font-medium">{money(c.amount)}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="History" hint="Everything that was done to this contract, who did it and when.">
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
      </Section>

      {visiting ? <VisitDialog open onOpenChange={setVisiting} amc={a} env={data.uploadEnv} today={data.today} /> : null}
      {reasonDialog}
    </div>
  );
}
