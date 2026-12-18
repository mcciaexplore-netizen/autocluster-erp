import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { StaffForm } from "@/components/payadv/masters/staff-form";
import { Button } from "@/components/ui/button";
import { getStaffForm } from "@/lib/payadv/data/staff";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Edit Staff Member" };

export default function EditStaffPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="mx-auto max-w-3xl">
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2">
        <Link href="/payment-desk/staff">
          <ArrowLeft aria-hidden /> Back to Staff & Authorities
        </Link>
      </Button>
      <PageHeader title="Edit Staff Member" />
      <Suspense fallback={<FormSkeleton />}>
        <Body params={params} />
      </Suspense>
    </div>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await getStaffForm(id);
  return <StaffForm key={`${data.id}-${data.values.fullName}`} data={data} />;
}
