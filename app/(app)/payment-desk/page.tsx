import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { getDeskHome } from "@/lib/payadv/data/home";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Payment Desk" };

export default function PaymentDeskPage() {
  return (
    <div>
      <PageHeader title="Payment Desk" description="Payment Advice, Cash Vouchers, Staff Reimbursements and Refunds, from request to payment." />
      <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const home = await getDeskHome();
  if (!home.org) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6">
        <p className="text-base">Your sign-in is not part of a Payment Desk organisation yet.</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {home.platform ? (
            <>
              Create one under <Link className="font-medium text-primary underline" href="/payment-desk/platform">Organisations</Link>.
            </>
          ) : (
            "Ask your organisation administrator to add you."
          )}
        </p>
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <p className="text-base">
        You are working in <span className="font-medium text-primary">{home.org.name}</span>.
      </p>
      {home.canSubmit ? (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {home.types.map((t) => (
            <li key={t.type}>
              <Link href={`/payment-desk/new/${t.type.toLowerCase()}`} className="block rounded-xl border border-border p-4 font-medium text-primary hover:bg-secondary">
                New {t.label}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
