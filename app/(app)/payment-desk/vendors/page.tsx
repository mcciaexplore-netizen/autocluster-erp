import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { ImportButton } from "@/components/payadv/masters/import-button";
import { VendorList } from "@/components/payadv/masters/vendor-list";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getVendorsPage } from "@/lib/payadv/data/vendors";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Vendors" };

type Sp = Promise<Record<string, string | string[] | undefined>>;

export default function VendorsPage({ searchParams }: { searchParams: Sp }) {
  return (
    <div>
      <PageHeader
        title="Vendors"
        description="The vendors your organisation pays. A vendor is switched off, never deleted, because requests keep pointing at it."
        actions={
          <>
            <ImportButton kind="vendors" />
            <Button asChild size="lg">
              <Link href="/payment-desk/vendors/new">
                <Plus aria-hidden /> New Vendor
              </Link>
            </Button>
          </>
        }
      />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Sp }) {
  const d = await getVendorsPage(await searchParams);
  return <VendorList rows={d.rows} total={d.total} page={d.page} totalPages={d.totalPages} q={d.q} status={d.status} />;
}
