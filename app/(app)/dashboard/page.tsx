import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { CardLoader } from "@/components/dashboard/card-loader";
import { ListDateFilter } from "@/components/invoicing/list-date-filter";
import { Skeleton } from "@/components/ui/skeleton";
import { getDashboardPage } from "@/lib/dashboard-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Management dashboard" };

export default function Route({ searchParams }: PageProps<"/dashboard">) {
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Management dashboard" description="What each part of ACDRI is doing, for the dates you choose. It only reads what the other modules already hold; nothing here can be changed." />
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const d = await getDashboardPage(await searchParams);
  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-2xl border bg-card p-4">
        <ListDateFilter value={d.ctx.range} label="Dates" fyStartMonth={d.fyStartMonth} noAll />
        <p className="mt-2 text-sm text-muted-foreground">
          {d.ctx.range.label}. The financial year starts in {d.fyMonthName}.
          {d.limitedTo ? ` You see the cards for your own ${d.limitedTo.length === 1 ? "department" : "departments"}${d.limitedTo.length ? ` (${d.limitedTo.join(", ")})` : ""}.` : ""}
        </p>
      </div>
      {d.cards.length ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {d.cards.map((c) => (
            <Suspense key={c.key} fallback={<Skeleton className="h-48 w-full rounded-xl" />}>
              <CardLoader card={c} ctx={d.ctx} />
            </Suspense>
          ))}
        </div>
      ) : (
        <p className="rounded-2xl border bg-card p-4 text-base text-muted-foreground">There are no cards for you yet. A card appears here when its module is switched on and you hold that module&apos;s view right.</p>
      )}
    </div>
  );
}
