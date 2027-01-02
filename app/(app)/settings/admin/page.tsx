import type { Metadata } from "next";
import { Suspense } from "react";
import { BillSettings } from "@/components/admin/bill-settings";
import { FinancialYearSetting } from "@/components/admin/financial-year-setting";
import { BillServiceSettings } from "@/components/admin/bill-service-settings";
import { RequestListSettings } from "@/components/admin/request-list-settings";
import { ExpenseHeadSettings } from "@/components/admin/expense-head-settings";
import { AdminSettings } from "@/components/admin/settings-view";
import { AreaGate } from "@/components/auth/area-gate";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { getAdminSettingsAccess, getBillSettingsView, getFinancialYearView } from "@/lib/admin-bill-data";
import { getExpenseHeadsView } from "@/lib/admin-expense-data";
import { getRequestListsView } from "@/lib/admin-request-data";
import { getBillServicesView } from "@/lib/admin-vendor-bill-data";
import { getAdminSettingsPage } from "@/lib/admin-module-data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Admin settings" };

/** Settings > Admin: when the agreement-expiry reminders go out. */
export default function AdminSettingsPage() {
  return (
    <AreaGate perm={["admin.settings", "invoicing.settings"]} module="admin" area="the Admin settings">
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Admin" description="When the Admin department is reminded, the month the financial year starts (shown here, set in Settings > Invoicing), and the tax parts of the monthly rent bills." />
        <Suspense fallback={<FormSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </AreaGate>
  );
}

async function Body() {
  const { canReminders } = await getAdminSettingsAccess();
  const [s, fy, bills, heads, services, requestLists] = await Promise.all([canReminders ? getAdminSettingsPage() : Promise.resolve(null), getFinancialYearView(), getBillSettingsView(), canReminders ? getExpenseHeadsView() : Promise.resolve(null), canReminders ? getBillServicesView() : Promise.resolve(null), canReminders ? getRequestListsView() : Promise.resolve(null)]);
  return (
    <div className="flex flex-col gap-6">
      {s ? <AdminSettings expiryReminderFirstDays={s.expiryReminderFirstDays} expiryReminderSecondDays={s.expiryReminderSecondDays} annualEscalationPct={s.annualEscalationPct} /> : null}
      <FinancialYearSetting v={fy} />
      <BillSettings v={bills} />
      {heads ? <ExpenseHeadSettings v={heads} /> : null}
      {services ? <BillServiceSettings v={services} /> : null}
      {requestLists ? <RequestListSettings v={requestLists} /> : null}
    </div>
  );
}
