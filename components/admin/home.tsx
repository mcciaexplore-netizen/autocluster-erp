import Link from "next/link";
import { Building2 } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { formatDate } from "@/lib/format";
import type { AdminHomeView } from "@/lib/admin/views";
import { rupees } from "@/lib/admin/format";
import { AgreementTag, Section } from "./ui";

const Count = ({ label, value }: { label: string; value: number }) => (
  <div className="rounded-xl border p-3">
    <p className="text-2xl font-semibold">{value.toLocaleString("en-IN")}</p>
    <p className="text-sm text-muted-foreground">{label}</p>
  </div>
);

/** Admin's overview: how many tenants, agreements and spaces, and the agreements that need a look. */
export function AdminHome({ data }: { data: AdminHomeView }) {
  const c = data.counts;
  if (!c.tenants && !c.spaces && !data.attention.length)
    return (
      <EmptyState
        icon={Building2}
        title="Nothing to show yet"
        description={data.can.manage ? "Add the spaces that are let out, then the tenants and their agreements." : "Spaces, tenants and agreements appear here once Admin adds them."}
        action={
          data.can.manage ? (
            <Link href="/admin/spaces" className="font-medium text-primary underline-offset-2 hover:underline">
              Add the first space
            </Link>
          ) : undefined
        }
      />
    );
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Count label="Active tenants" value={c.tenants} />
        <Count label="Agreements running" value={c.runningAgreements} />
        <Count label="Agreements needing a look" value={c.endingSoon} />
        <Count label="Spaces" value={c.spaces} />
        <Count label="Spaces free today" value={c.freeSpaces} />
        <Count label="Rent or electricity changes waiting for approval" value={c.ratesWaiting} />
      </div>
      <Section title="Agreements needing a look" hint="About to end, or past their end date and not ended. The soonest first.">
        {data.attention.length ? (
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.attention.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-3 text-sm">
                <Link href={`/admin/tenants/${a.tenantId}`} className="min-w-0 font-medium text-primary wrap-anywhere">
                  {a.tenantName} · {a.spaceName}
                </Link>
                <span className="text-muted-foreground">Ends {formatDate(a.endsOn)}</span>
                <span className="flex items-center gap-2">
                  <AgreementTag state={a.state} />
                  <span className="font-medium">{rupees(a.rentNowPaise)} a month</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No agreement is about to end.</p>
        )}
      </Section>
    </div>
  );
}
