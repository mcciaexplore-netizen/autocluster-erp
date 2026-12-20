"use client";

import { useRouter } from "next/navigation";
import { CompanyForm, EMPTY_COMPANY } from "./company-form";

export function NewCompanyPage({ lists }: { lists: Parameters<typeof CompanyForm>[0]["lists"] }) {
  const router = useRouter();
  return (
    <div className="rounded-2xl border bg-card p-4 sm:p-5">
      <CompanyForm initial={EMPTY_COMPANY} lists={lists} onCancel={() => router.push("/crm/companies")} onSaved={(id) => router.push(`/crm/companies/${id}`)} />
    </div>
  );
}
