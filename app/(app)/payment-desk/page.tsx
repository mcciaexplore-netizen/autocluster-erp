import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/common/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { getDeskHome } from "@/lib/payadv/data/home";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Payment Desk" };

/** The original's front page: "What would you like to submit?" with one card per request type (names come from the organisation's own settings). */
const CARDS: Record<string, { href: string; description: string; bar: string; border: string }> = {
  PAYMENT_ADVICE: { href: "/payment-desk/new/payment_advice", description: "For payments made by NEFT to a vendor or beneficiary.", bar: "bg-[#2e8b57]", border: "border-[#2e8b57]/35 hover:border-[#2e8b57]" },
  CASH_VOUCHER: { href: "/payment-desk/new/cash_voucher", description: "For cash reimbursements paid directly to the submitter.", bar: "bg-[#e8a33d]", border: "border-[#e8a33d]/45 hover:border-[#e8a33d]" },
  REIMBURSEMENT: { href: "/payment-desk/new/reimbursement", description: "For expense reimbursements paid to the submitter, in cash or online.", bar: "bg-fuchsia-600", border: "border-fuchsia-300 hover:border-fuchsia-600" },
  REFUND: { href: "/payment-desk/new/refund", description: "Request a third party refund with payee, amount, bank details, and documents.", bar: "bg-teal-600", border: "border-teal-300 hover:border-teal-600" },
};

export default function PaymentDeskPage() {
  return (
    <div>
      <PageHeader title="Payment Desk" description="Finance & Accounts: Payment Advice, Cash Payment Vouchers, Staff Reimbursements and Third Party Refunds, from request to payment." />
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
  if (!home.canSubmit) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6">
        <p className="text-base">
          You are working in <span className="font-medium text-primary">{home.org.name}</span>.
        </p>
        <p className="mt-2 text-sm text-muted-foreground">Use the tabs above to open your work.</p>
      </div>
    );
  }
  const cards = home.types.filter((t) => CARDS[t.type]);
  return (
    <section>
      <div className="mb-5 text-center">
        <h2 className="font-heading text-2xl text-primary">What would you like to submit?</h2>
        <p className="mt-1 text-sm text-muted-foreground">Choose the document that matches your payment request.</p>
      </div>
      {cards.length ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((t) => {
            const c = CARDS[t.type];
            return (
              <li key={t.type} className="flex">
                <Link href={c.href} className={cn("group flex w-full flex-col rounded-xl border bg-card p-4 shadow-sm transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lg active:translate-y-0 active:scale-[0.99]", c.border)}>
                  <span className={cn("mb-3 block h-1.5 w-12 rounded-full transition-all duration-200 group-hover:w-16", c.bar)} />
                  <h3 className="truncate font-heading text-lg text-primary">{t.label}</h3>
                  <p className="mt-1 line-clamp-2 text-sm leading-5 text-muted-foreground" title={c.description}>{c.description}</p>
                  <span className="mt-auto pt-3 text-sm font-medium text-primary">Open form →</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-center text-sm text-muted-foreground">Your organisation has not switched any request type on yet. Ask your organisation administrator.</p>
      )}
    </section>
  );
}
