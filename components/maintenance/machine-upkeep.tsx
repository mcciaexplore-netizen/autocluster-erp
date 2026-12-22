"use client";

import { Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Tag, stamp, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { endDowntimeAction } from "@/lib/actions/maintenance-request";
import { formatDate } from "@/lib/format";
import { lasted } from "@/lib/maintenance/ist";
import type { EquipmentDetailView, PmRow } from "@/lib/maintenance/views";
import { DowntimeDialog, PmDialog } from "./request-dialogs";
import { AmcTag, RequestStatusTag, Section, UrgencyTag, kindLabel } from "./ui";

/** A machine's requests, its maintenance periods and its preventive tasks, on the machine's page. */
export function MachineUpkeep({ data }: { data: EquipmentDetailView }) {
  const m = data.machine;
  const retired = m.status === "RETIRED";
  const { pending, run } = useAct();
  const [down, setDown] = useState(false);
  const [pm, setPm] = useState<PmRow | "new" | null>(null);
  const raiseHref = `/maintenance/requests/new?machine=${m.id}`;

  return (
    <>
      <Section
        title="Maintenance requests"
        hint="Breakdowns, maintenance work and preventive tasks of this machine."
        actions={
          <>
            {data.can.raise && !retired ? (
              <Button asChild size="sm">
                <Link href={raiseHref}>
                  <Plus aria-hidden /> Raise a request
                </Link>
              </Button>
            ) : null}
            <Button asChild size="sm" variant="outline">
              <Link href={`/maintenance/requests?machine=${m.id}`}>All of its requests</Link>
            </Button>
          </>
        }
      >
        {data.requests.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.requests.map((r) => (
              <li key={r.id} className="p-3 text-sm">
                <Link href={`/maintenance/requests/${r.id}`} className="block">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-primary">{r.requestNo}</span>
                    <RequestStatusTag status={r.status} />
                    <UrgencyTag urgency={r.urgency} />
                    <span className="text-muted-foreground">{kindLabel(r.kind)}</span>
                  </span>
                  <span className="mt-1 line-clamp-2 block wrap-anywhere">{r.problem}</span>
                  <span className="block text-xs text-muted-foreground">
                    {stamp(r.noticedAt)} · {r.raisedByName}
                    {r.assignedToName ? ` · given to ${r.assignedToName}` : ""}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No request has been raised for this machine.</p>
        )}
      </Section>

      <Section
        title="Time under maintenance"
        hint="Every period the machine could not be used. A breakdown request opens one, and closes it when the request is done."
        actions={
          data.can.manage && !retired ? (
            <Button size="sm" variant="outline" onClick={() => setDown(true)}>
              Put it under maintenance
            </Button>
          ) : null
        }
      >
        {data.downtime.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.downtime.map((d) => (
              <li key={d.id} className="flex flex-col gap-1 p-3 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">
                    {d.endsAt ? `${stamp(d.startsAt)} to ${stamp(d.endsAt)}` : `From ${stamp(d.startsAt)}, not ended yet`}
                  </span>
                  {d.active ? <Tag tone="soon">Going on now</Tag> : d.planned ? <Tag tone="info">Planned</Tag> : null}
                  <span className="text-muted-foreground">{lasted(d.startsAt, d.endsAt)}</span>
                </p>
                <p className="wrap-anywhere">{d.reason}</p>
                {d.requestId && d.requestNo ? (
                  <Link href={`/maintenance/requests/${d.requestId}`} className="font-medium text-primary underline-offset-2 hover:underline">
                    {d.requestNo}
                  </Link>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Added by {d.by}
                  {d.endedBy ? `, ended by ${d.endedBy}` : ""}
                </p>
                {data.can.manage && (d.active || d.planned) && !retired ? (
                  <div>
                    <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => endDowntimeAction(d.id, null), "Machine back in service")}>
                      {d.planned ? "Cancel this planned period" : d.endsAt ? "End it now instead" : "End it now"}
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">The machine has not been out of use.</p>
        )}
      </Section>

      <Section title="AMC cover" hint="The annual maintenance contracts that cover this machine.">
        {data.amcs.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.amcs.map((c) => (
              <li key={c.id} className="p-3 text-sm">
                <Link href={`/maintenance/amcs/${c.id}`} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-primary wrap-anywhere">{c.vendorName}</span>
                  <AmcTag st={c.st} />
                  <span className="text-muted-foreground">
                    {formatDate(c.startsOn)} to {formatDate(c.endsOn)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No AMC covers this machine.</p>
        )}
      </Section>

      <Section
        title="Preventive tasks"
        hint="A task that comes round every so many days or months. A request is made when it falls due."
        actions={
          data.can.manage && !retired ? (
            <Button size="sm" variant="outline" onClick={() => setPm("new")}>
              <Plus aria-hidden /> Add a task
            </Button>
          ) : null
        }
      >
        {data.pm.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.pm.map((t) => (
              <li key={t.id} className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-medium wrap-anywhere">{t.title}</span>
                    {!t.isActive ? <Tag tone="cancelled">Switched off</Tag> : null}
                  </p>
                  <p className="text-muted-foreground">
                    Every {t.everyN} {t.unit === "DAYS" ? (t.everyN === 1 ? "day" : "days") : t.everyN === 1 ? "month" : "months"} · next due {formatDate(t.nextDueOn)}
                    {t.lastDoneOn ? ` · last done ${formatDate(t.lastDoneOn)}` : ""}
                  </p>
                  {t.openRequestId ? (
                    <Link href={`/maintenance/requests/${t.openRequestId}`} className="font-medium text-primary underline-offset-2 hover:underline">
                      Its request is open
                    </Link>
                  ) : null}
                </div>
                {data.can.manage && !retired ? (
                  <Button size="sm" variant="outline" onClick={() => setPm(t)}>
                    <Pencil aria-hidden /> Change
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No preventive task is set for this machine.</p>
        )}
      </Section>

      {down ? <DowntimeDialog open onOpenChange={setDown} machine={{ id: m.id, equipmentId: m.equipmentId }} nowLocal={data.nowLocal} /> : null}
      {pm ? <PmDialog open onOpenChange={(o) => !o && setPm(null)} machine={{ id: m.id, equipmentId: m.equipmentId }} task={pm === "new" ? null : pm} today={data.today} /> : null}
    </>
  );
}
