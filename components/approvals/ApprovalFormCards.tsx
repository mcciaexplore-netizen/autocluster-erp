import { AppCard, type CardApp } from "@/components/approvals/host/AppCard";
import { APP_ENTRY, BUDGET_ENTRY } from "@/lib/approvals/approvals.manifest";

/** The forms for raising a request (HR, Expenditure, Budget), as cards on the Approval System page. They are for everyone who signs in: nothing has to be ticked. */
const FORMS: { app: CardApp; href: string }[] = [
  { app: { id: "approval-form-hr", name: "HR Approval Form", description: "Raise an HR request, for example a certificate or a letter.", icon: "UserCheck" }, href: APP_ENTRY.hr },
  { app: { id: "approval-form-expenditure", name: "Expenditure Approval Form", description: "Raise an expense of any amount. ₹10,000 and above goes on to the DG.", icon: "Wallet" }, href: APP_ENTRY.exp },
  { app: { id: "approval-form-budget", name: "Budget Approval Form", description: "Raise a budget request for an event", icon: "Banknote" }, href: BUDGET_ENTRY },
];

export function ApprovalFormCards() {
  return (
    <section aria-labelledby="approval-forms-title" className="mb-10">
      <h2 id="approval-forms-title" className="mb-4 text-lg text-ink">Approval Forms</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-6">
        {FORMS.map((f) => <AppCard key={f.app.id} app={f.app} href={f.href} cta="Open form" />)}
      </div>
    </section>
  );
}
