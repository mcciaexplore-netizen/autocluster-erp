"use client";

import { Section } from "@/components/admin/ui";
import { BillCard } from "@/components/admin/bills-view";
import { Button } from "@/components/ui/button";
import { useAct } from "@/components/projects/ui";
import { linkTenantCompanyAction } from "@/lib/actions/admin-bills";
import { rupees } from "@/lib/admin/format";
import { monthLabel } from "@/lib/admin/rent-bill";
import type { TenantBillingView } from "@/lib/admin/bill-views";

/** On the tenant's page: the company bills are made out to, what is owed or paid in advance, and every rent bill. */
export function TenantBilling({ tenantId, data }: { tenantId: string; data: TenantBillingView }) {
  const { pending, run } = useAct();
  const t = data.totals;
  return (
    <div className="mt-4 flex flex-col gap-4">
      <Section title="Rent bills and dues" hint="The monthly bills made for this tenant, and what has been paid. Accounts raise the bills and record the payments in Invoicing.">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Billed (raised)", rupees(t.billedPaise)],
            ["Received", rupees(t.receivedPaise)],
            ["Owed now", rupees(t.owedPaise)],
            ["Paid in advance", rupees(t.advancePaise)],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0 rounded-xl border p-3">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="text-lg font-semibold wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm text-muted-foreground">
          {data.company ? (
            <>
              Bills are made out to <span className="font-medium text-foreground">{data.company.name}</span> in the company list{data.company.made ? " (made from this tenant, marked Tenant, and not counted as a customer enquiry)" : " (an existing company)"}.
            </>
          ) : (
            "No company is linked yet. It is made from the tenant's details when the first bill is made."
          )}
        </p>
        {data.gstWarning ? (
          <p role="alert" className="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 wrap-anywhere">
            {data.gstWarning}
          </p>
        ) : null}
        {!data.company && data.candidates.length ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {data.candidates.map((c) => (
              <Button key={c.id} type="button" variant="outline" disabled={pending} onClick={() => run(() => linkTenantCompanyAction({ tenantId, companyId: c.id }), "The tenant was linked to the company.")}>
                Use the existing company {c.name}
              </Button>
            ))}
          </div>
        ) : null}
      </Section>
      <Section title="Every rent bill">
        {data.bills.length ? (
          <ul className="flex flex-col gap-3">
            {data.bills.map((b) => (
              <BillCard key={b.id} b={{ ...b, space: `${monthLabel(b.month)}: ${b.space}` }} can={data.can} showTenant={false} />
            ))}
          </ul>
        ) : (
          <p className="text-base text-muted-foreground">No rent bill has been made for this tenant yet.</p>
        )}
      </Section>
    </div>
  );
}
