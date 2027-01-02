import type { Metadata } from "next";
import { Suspense } from "react";
import { ExpensesView } from "@/components/admin/expenses-view";
import { PageHeader } from "@/components/common/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { getExpensesPage } from "@/lib/admin-expense-data";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Space-wise expenses" };

export default function Route({ searchParams }: { searchParams: Promise<{ month?: string; year?: string }> }) {
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Space-wise expenses" description="What the building costs, by space and by head, for a month or a financial year. A record and a report only: nothing goes on a bill." />
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Promise<{ month?: string; year?: string }> }) {
  const sp = await searchParams;
  return <ExpensesView data={await getExpensesPage({ month: typeof sp.month === "string" ? sp.month : undefined, year: typeof sp.year === "string" ? sp.year : undefined })} />;
}
