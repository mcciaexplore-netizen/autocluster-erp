"use client";

import Link from "next/link";
import { useState } from "react";
import { useAskReason } from "@/components/common/reason-dialog";
import { stamp, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { cancelRequestAction } from "@/lib/actions/maintenance-request";
import { lasted } from "@/lib/maintenance/ist";
import { isOpenRequest } from "@/lib/maintenance/states";
import type { RequestDetailView } from "@/lib/maintenance/views";
import { ActionDialog, AssignDialog } from "./request-dialogs";
import { Fact, Section, StatusTag, RequestStatusTag, UrgencyTag, kindLabel, urgencyLabel } from "./ui";

/** One request: what is wrong, who has it, what was done, the time the machine was down, and everything that happened to it. */
export function RequestDetail({ data }: { data: RequestDetailView }) {
  const r = data.request;
  const m = data.machine;
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [assigning, setAssigning] = useState(false);
  const [noting, setNoting] = useState(false);
  const [closing, setClosing] = useState(false);
  const open = isOpenRequest(r.status);

  async function cancel() {
    const reason = await askReason({ title: `Cancel ${r.requestNo}?`, description: "Use this for a request raised by mistake or no longer needed. It stays in the list as Cancelled, with your reason.", confirmLabel: "Cancel the request" });
    if (reason) run(() => cancelRequestAction(r.id, reason), "Request cancelled");
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/maintenance/requests" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
          ← All requests
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold wrap-anywhere">{r.requestNo}</h1>
            <p className="text-lg wrap-anywhere">
              <Link href={`/maintenance/machines/${m.id}`} className="text-primary underline-offset-2 hover:underline">
                {m.equipmentId}
              </Link>
              , {m.name}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <RequestStatusTag status={r.status} />
              <UrgencyTag urgency={r.urgency} />
              <StatusTag status={m.status as never} />
            </div>
          </div>
          {open && (data.can.manage || data.can.cancel) ? (
            <div className="flex flex-wrap gap-2">
              {data.can.manage ? (
                <>
                  <Button variant="outline" onClick={() => setAssigning(true)}>
                    {r.assignedToName ? "Give to someone else" : "Give to someone"}
                  </Button>
                  <Button variant="outline" onClick={() => setNoting(true)}>
                    Write down the action
                  </Button>
                  <Button onClick={() => setClosing(true)}>Mark it done</Button>
                </>
              ) : null}
              {data.can.cancel ? (
                <Button variant="outline" disabled={pending} onClick={() => void cancel()}>
                  Cancel the request
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <Section title="The request">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label="Kind">{kindLabel(r.kind)}</Fact>
          <Fact label="Urgency">{urgencyLabel(r.urgency)}</Fact>
          <Fact label="Department">{m.deptName}</Fact>
          <Fact label="Noticed">{stamp(r.noticedAt)}</Fact>
          <Fact label="Raised by">{r.raisedByName}</Fact>
          <Fact label="Given to">{r.assignedToName ? `${r.assignedToName}${r.assignedAt ? `, ${stamp(r.assignedAt)}` : ""}` : ""}</Fact>
          <Fact label="Machine down">{r.machineDown ? "Yes, it could not be used" : "No"}</Fact>
          {r.pmTitle ? <Fact label="Preventive task">{r.pmTitle}</Fact> : null}
        </dl>
        <h3 className="mt-4 mb-1 text-base font-semibold">What is wrong</h3>
        <p className="whitespace-pre-wrap wrap-anywhere">{r.problem}</p>
      </Section>

      <Section title="Action taken">
        {r.actionTaken || r.partsUsed || r.vendorName || r.fixedAt ? (
          <>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
              <Fact label="Vendor">{r.vendorName}</Fact>
              <Fact label="Fixed on">{r.fixedAt ? stamp(r.fixedAt) : ""}</Fact>
              <Fact label="Closed by">{r.closedByName ?? ""}</Fact>
            </dl>
            {r.actionTaken ? <p className="mt-3 whitespace-pre-wrap wrap-anywhere">{r.actionTaken}</p> : null}
            {r.partsUsed ? (
              <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground wrap-anywhere">
                <span className="font-medium text-foreground">Parts used: </span>
                {r.partsUsed}
              </p>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing has been written down yet.</p>
        )}
        {r.status === "CANCELLED" ? <p className="mt-3 rounded-xl border border-neutral-300 bg-neutral-100 p-3 text-sm wrap-anywhere">Cancelled by {r.closedByName}. Reason: {r.cancelReason}</p> : null}
      </Section>

      {data.downtime.length ? (
        <Section title="Time the machine was down" hint="Opened with the request and closed when it is done or cancelled.">
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.downtime.map((d) => (
              <li key={d.id} className="p-3 text-sm">
                <p>
                  {stamp(d.startsAt)} to {d.endsAt ? stamp(d.endsAt) : "now"} <span className="text-muted-foreground">({lasted(d.startsAt, d.endsAt)})</span>
                </p>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="History" hint="Everything that was done to this request, who did it and when.">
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

      {assigning ? <AssignDialog open onOpenChange={setAssigning} request={{ id: r.id, requestNo: r.requestNo, assignedToId: r.assignedToId }} people={data.people} /> : null}
      {noting ? <ActionDialog open onOpenChange={setNoting} mode="note" request={r} vendors={data.vendors} nowLocal={data.nowLocal} /> : null}
      {closing ? <ActionDialog open onOpenChange={setClosing} mode="done" request={r} vendors={data.vendors} nowLocal={data.nowLocal} /> : null}
      {reasonDialog}
    </div>
  );
}
