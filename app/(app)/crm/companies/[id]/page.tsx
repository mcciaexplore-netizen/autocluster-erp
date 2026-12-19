import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { CompanyDetailView } from "@/components/crm/companies/company-detail";
import { Button } from "@/components/ui/button";
import { getCompanyDetail } from "@/lib/crm-m3-data";
import { blobEnv } from "@/lib/blob";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { eq } from "drizzle-orm";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Company" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function Page({ params }: PageProps<"/crm/companies/[id]">) {
  return (
    <div className="mx-auto max-w-5xl">
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2">
        <Link href="/crm/companies">
          <ArrowLeft aria-hidden /> All companies
        </Link>
      </Button>
      <Suspense fallback={<FormSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </div>
  );
}

async function Detail({ params }: { params: PageProps<"/crm/companies/[id]">["params"] }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const detail = await getCompanyDetail(id);
  if (!detail) notFound();
  const [set] = await db.select({ tpl: settings.ndaTemplateFileId }).from(settings).where(eq(settings.id, 1));
  return <CompanyDetailView detail={detail} uploadEnv={blobEnv()} ndaTemplateId={set?.tpl ?? null} />;
}
