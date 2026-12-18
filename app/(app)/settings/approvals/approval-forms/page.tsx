import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Banknote, UserCheck, Wallet } from "lucide-react";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { requirePage } from "@/lib/approvals/guard";

/** Reads who is signed in (a 404 for anyone but the Support Admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Approval Forms" };

const FORMS = [
  { href: "/settings/approvals/approval-forms/hr", title: "HR form", text: "The form staff fill in to raise an HR request: its fields, their names and order, and your own extra fields.", Icon: UserCheck },
  { href: "/settings/approvals/approval-forms/expenditure", title: "Expenditure form", text: "The one expense form, with the same fields for every amount. From ₹10,000 it also goes to the Super Admin.", Icon: Wallet },
  { href: "/settings/approvals/approval-forms/budget", title: "Budget form", text: "The budget approval form for events, with income, expenses and revision tracking.", Icon: Banknote },
] as const;

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

/**
 * Approval Forms: the forms staff use to raise a request, each opening its editor (also HR, Expenditure and Budget in the sidebar).
 * Ported from the App Hub's Administrator > Approval Forms; "requireHeadAdmin" there is the approvals admin (the Support Admin) here.
 * ERP HOST DIFFERENCE: the Watching sentence points to the Watching screens (/settings/approvals/watching) instead of the hub's Users page.
 */
async function Body() {
  await requirePage("approvals_admin");
  return (
    <div className="space-y-5">
      <div><h2 className="text-xl">Approval Forms</h2><p className="mt-1 text-sm text-muted">Choose a form to change what it asks. A saved change shows the next time someone opens the form. Who may view requests without approving them (Watching) is set for each person under <Link href="/settings/approvals/watching" className="text-primary hover:underline">Watching</Link>.</p></div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FORMS.map((f) => (
          <Link key={f.href} href={f.href} className="card-lift glass !rounded-md flex flex-col gap-2 p-5">
            <span className="grid h-10 w-10 place-items-center rounded-[10px] bg-blue-tint text-primary"><f.Icon size={20} /></span>
            <span className="text-lg font-semibold text-ink">{f.title}</span>
            <span className="text-sm text-muted">{f.text}</span>
            <span className="mt-1 text-sm font-semibold text-primary">Edit form →</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
