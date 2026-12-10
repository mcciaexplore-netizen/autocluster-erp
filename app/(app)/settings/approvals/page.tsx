import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/approvals/PageHeader";
import { TableSkeleton } from "@/components/approvals/Skeletons";
import { requirePage } from "@/lib/approvals/guard";

/** Reads who is signed in (a 404 for anyone but the approvals admin), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Approvals set-up" };

const SCREENS = [
  { href: "/settings/approvals/approval-forms", title: "Approval forms", text: "What the HR, expenditure and budget forms ask." },
  { href: "/settings/approvals/categories", title: "Expense types", text: "The kinds of expense people can choose." },
  { href: "/settings/approvals/hr-categories", title: "HR request types", text: "The kinds of HR request, and who decides them." },
  { href: "/settings/approvals/publications", title: "Publication types", text: "Publications and their types, for publication expenses." },
  { href: "/settings/approvals/departments", title: "Departments", text: "The departments on the budget form." },
  { href: "/settings/approvals/access", title: "Access", text: "Who approves, who gives the final approval and who sees everything." },
  { href: "/settings/approvals/watching", title: "Watching", text: "People who may follow requests without deciding them." },
  { href: "/settings/approvals/import", title: "Imports", text: "Bring in old approval records from another system." },
  { href: "/settings/approvals/settings", title: "Notifications", text: "The values the module runs on: emails, reminders and limits." },
  { href: "/settings/approvals/audit", title: "Audit log", text: "Every change made in these set-up screens." },
] as const;

export default function Page() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <Body />
    </Suspense>
  );
}

/** Settings > Approvals: the start page of the Approval System's set-up, one card per screen. */
async function Body() {
  await requirePage("approvals_admin");
  return (
    <>
      <PageHeader title="Approvals set-up" intro="Everything the Approval System runs on. Who may approve is also given in Settings > Roles (the Approvals permissions)." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SCREENS.map((s) => (
          <Link key={s.href} href={s.href} className="card-lift glass !rounded-md flex flex-col gap-1 p-5">
            <span className="font-semibold text-ink">{s.title}</span>
            <span className="text-sm text-muted">{s.text}</span>
          </Link>
        ))}
      </div>
    </>
  );
}
