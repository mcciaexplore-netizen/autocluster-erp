import { Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import type { HomeView } from "@/lib/maintenance/views";
import { AmcTag, CalTag, RequestStatusTag, Section, UrgencyTag } from "./ui";

function Card({ href, n, label, note, cls }: { href: string; n: number; label: string; note?: string; cls: string }) {
  return (
    <Link href={href} className={`rounded-2xl border p-4 ${cls}`}>
      <span className="block text-3xl font-semibold">{n}</span>
      <span className="block text-base font-medium wrap-anywhere">{label}</span>
      {note ? <span className="block text-sm wrap-anywhere">{note}</span> : null}
    </Link>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;
const row = "flex flex-col gap-1 p-3 text-sm";

/** The Maintenance front page: four cards for what needs attention, and a short list behind each. */
export function MaintenanceHome({ data }: { data: HomeView }) {
  const c = data.cards;
  const m = data.machines;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Maintenance</h1>
          <p className="text-muted-foreground">
            {m.total
              ? `${m.total} ${m.total === 1 ? "machine" : "machines"} in the register: ${m.inService} in service, ${m.underMaintenance} under maintenance, ${m.outOfCalibration} out of calibration, ${m.retired} retired.`
              : "No machine is in the register yet."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.can.raise ? (
            <Button asChild variant="outline">
              <Link href="/maintenance/requests/new">
                <Plus aria-hidden /> Raise a request
              </Link>
            </Button>
          ) : null}
          {data.can.add ? (
            <Button asChild>
              <Link href="/maintenance/machines/new">
                <Plus aria-hidden /> Add a machine
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card href="/maintenance/calibration?state=OVERDUE" n={c.overdue} label="Overdue calibrations" note="Marked out of calibration" cls="border-red-300 bg-red-50 text-red-900" />
        <Card href="/maintenance/calibration?state=DUE_SOON" n={c.dueSoon} label="Due soon" note={`In ${data.leadDays.calibration} days or less`} cls="border-amber-300 bg-amber-50 text-amber-900" />
        <Card href="/maintenance/requests" n={c.openRequests} label="Open requests" note={c.urgentRequests ? `${c.urgentRequests} urgent` : "None urgent"} cls="border-sky-300 bg-sky-50 text-sky-900" />
        <Card href="/maintenance/amcs?state=ENDING_SOON" n={c.amcsEndingSoon} label="AMCs ending soon" note={`In ${data.leadDays.amc} days or less`} cls="border-violet-300 bg-violet-50 text-violet-900" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Calibration needing attention" actions={<Link href="/maintenance/calibration" className="text-sm font-medium text-primary underline-offset-2 hover:underline">All of it</Link>}>
          {data.calibration.length ? (
            <ul className="flex flex-col divide-y rounded-xl border">
              {data.calibration.map((r) => (
                <li key={r.id}>
                  <Link href={`/maintenance/machines/${r.id}`} className={row}>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-primary wrap-anywhere">{r.equipmentId}</span>
                      <CalTag cal={r.cal} />
                    </span>
                    <span className="wrap-anywhere">{r.name}</span>
                    <span className="text-muted-foreground">{r.deptName}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No machine is overdue or due soon.</Empty>
          )}
        </Section>

        <Section title="Open requests" actions={<Link href="/maintenance/requests" className="text-sm font-medium text-primary underline-offset-2 hover:underline">All requests</Link>}>
          {data.requests.length ? (
            <ul className="flex flex-col divide-y rounded-xl border">
              {data.requests.map((r) => (
                <li key={r.id}>
                  <Link href={`/maintenance/requests/${r.id}`} className={row}>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-primary">{r.requestNo}</span>
                      <RequestStatusTag status={r.status} />
                      <UrgencyTag urgency={r.urgency} />
                    </span>
                    <span className="wrap-anywhere">
                      {r.equipmentId}, {r.machineName}
                    </span>
                    <span className="line-clamp-2 text-muted-foreground wrap-anywhere">{r.problem}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No request is open.</Empty>
          )}
        </Section>

        <Section title="AMCs ending soon" actions={<Link href="/maintenance/amcs" className="text-sm font-medium text-primary underline-offset-2 hover:underline">All contracts</Link>}>
          {data.amcs.length ? (
            <ul className="flex flex-col divide-y rounded-xl border">
              {data.amcs.map((a) => (
                <li key={a.id}>
                  <Link href={`/maintenance/amcs/${a.id}`} className={row}>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-primary wrap-anywhere">{a.vendorName}</span>
                      <AmcTag st={a.st} />
                    </span>
                    <span className="text-muted-foreground">
                      Ends {formatDate(a.endsOn)} · {a.machines} {a.machines === 1 ? "machine" : "machines"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No contract ends in the next {data.leadDays.amc} days.</Empty>
          )}
        </Section>

        <Section title="Preventive tasks coming up">
          {data.tasks.length ? (
            <ul className="flex flex-col divide-y rounded-xl border">
              {data.tasks.map((t) => (
                <li key={t.id}>
                  <Link href={`/maintenance/machines/${t.machineId}`} className={row}>
                    <span className="font-medium wrap-anywhere">{t.title}</span>
                    <span className="text-muted-foreground wrap-anywhere">
                      {t.equipmentId} · due {formatDate(t.nextDueOn)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No preventive task falls due in the next {data.leadDays.pm} days.</Empty>
          )}
        </Section>
      </div>
    </div>
  );
}
