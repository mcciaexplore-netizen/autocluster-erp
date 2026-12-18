import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/approvals/PageHeader";
import { HistoricalFiles } from "@/components/approvals/HistoricalFiles";
import { HistoricalImport } from "@/components/approvals/HistoricalImport";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { requirePage } from "@/lib/approvals/guard";
import { listFileReferences } from "@/lib/approvals/historical/attachments";
import { listBatches } from "@/lib/approvals/historical/import";

/** Reads who is signed in (a 404 for anyone but the Support Admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Historical Import" };

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  await requirePage("approvals_admin");
  const [batches, files] = await Promise.all([listBatches(), listFileReferences()]);
  return (
    <>
      <PageHeader title="Historical Import" intro="Bring old approval records from another system into the Approval System as archived, read-only tickets, with their original details and approval history." />
      <HistoricalImport batches={batches} />
      <HistoricalFiles files={files} />
    </>
  );
}
