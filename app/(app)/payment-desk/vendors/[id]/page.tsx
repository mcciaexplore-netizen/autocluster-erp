import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { VendorBankAccountsAdmin } from "@/components/payadv/masters/vendor-bank-accounts-admin";
import { VendorForm } from "@/components/payadv/masters/vendor-form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getVendorForEdit } from "@/lib/payadv/data/vendors";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Edit Vendor" };

export default function EditVendorPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="mx-auto max-w-3xl">
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2">
        <Link href="/payment-desk/vendors">
          <ArrowLeft aria-hidden /> Back to Vendors
        </Link>
      </Button>
      <PageHeader title="Edit Vendor" />
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Body params={params} />
      </Suspense>
    </div>
  );
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { vendor, bankAccounts } = await getVendorForEdit(id);
  return (
    <div className="flex flex-col gap-10">
      <VendorForm
        key={`${vendor.id}-${vendor.updatedAt?.toISOString() ?? ""}`}
        vendorId={vendor.id}
        initial={{
          companyName: vendor.companyName,
          contactPerson: vendor.contactPerson ?? "",
          contactPhone: vendor.contactPhone ?? "",
          address: vendor.address ?? "",
          email: vendor.email ?? "",
          gstin: vendor.gstin ?? "",
          udyamNumber: vendor.udyamNumber ?? "",
          isMsme: vendor.isMsme,
          isActive: vendor.isActive,
        }}
      />
      <section aria-labelledby="bank-h" className="flex flex-col gap-3 border-t pt-6">
        <h2 id="bank-h" className="text-xl font-semibold text-primary">
          Saved Bank Accounts
        </h2>
        <p className="text-sm text-muted-foreground">
          Captured automatically from previous submissions for this vendor. By default every account is visible to any submitter who selects this vendor - restrict an account to specific submitter emails below if it should only be usable by one or a few people (e.g. an individual payee whose payments only one person handles).
        </p>
        <VendorBankAccountsAdmin accounts={bankAccounts} />
      </section>
    </div>
  );
}
