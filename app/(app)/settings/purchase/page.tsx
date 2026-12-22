import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { PurchaseMargins } from "@/components/purchase/settings-margins";
import { PurchaseSettings } from "@/components/purchase/settings-view";
import { getPurchaseSettingsPage } from "@/lib/purchase-data";
import { getMarginRows } from "@/lib/purchase-extras-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Purchase settings" };

/** Settings > Purchase: the item master import (and, for Admin, the numbers, limits and bands). */
export default function PurchaseSettingsPage() {
  return (
    <AreaGate perm={["purchase.settings", "purchase.import"]} module="purchase" area="the Purchase settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Purchase" description="Set-up for requests, quotations, orders and receipts, and the item master import." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  const [data, margins] = await Promise.all([getPurchaseSettingsPage(), getMarginRows()]);
  return (
    <div className="flex flex-col gap-5">
      <PurchaseSettings data={data} />
      {margins ? <PurchaseMargins rows={margins} /> : null}
    </div>
  );
}
