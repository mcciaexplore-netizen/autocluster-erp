import Link from "next/link";
import { Plus, Users } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { Tag } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import type { TenantListView } from "@/lib/admin/views";
import { rupees } from "@/lib/admin/format";
import { AgreementTag } from "./ui";

/** Every tenant, with the spaces they have now and the rent. Ended tenants stay in the list, marked. */
export function TenantList({ data }: { data: TenantListView }) {
  return (
    <div className="flex flex-col gap-4">
      {data.can.manage ? (
        <div className="flex justify-end">
          <Button asChild>
            <Link href="/admin/tenants/new">
              <Plus aria-hidden /> Add a tenant
            </Link>
          </Button>
        </div>
      ) : null}
      {data.tenants.length ? (
        <ul className="flex flex-col divide-y rounded-2xl border bg-card">
          {data.tenants.map((t) => (
            <li key={t.id} className="flex flex-col gap-2 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={`/admin/tenants/${t.id}`} className="min-w-0 text-lg font-semibold text-primary wrap-anywhere">
                  {t.name}
                </Link>
                {t.status === "ENDED" ? <Tag tone="cancelled">Ended</Tag> : null}
              </div>
              {t.contactName || t.phone ? (
                <p className="text-sm text-muted-foreground wrap-anywhere">{[t.contactName, t.phone].filter(Boolean).join(" · ")}</p>
              ) : null}
              {t.agreements.length ? (
                <ul className="flex flex-col gap-1 text-sm">
                  {t.agreements.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-medium wrap-anywhere">{a.spaceName}</span>
                      <AgreementTag state={a.state} />
                      <span>{rupees(a.rentNowPaise)} a month</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No agreement running.</p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={Users} title="No tenants yet" description={data.can.manage ? "Add a tenant, then their agreement for a space." : "Tenants appear here once Admin adds them."} />
      )}
    </div>
  );
}
