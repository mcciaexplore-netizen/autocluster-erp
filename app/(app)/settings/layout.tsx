import { connection } from "next/server";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { SETTINGS_PERMS } from "@/components/layout/nav";
import { SettingsTabs } from "@/components/users/settings-tabs";
import { switchedOffModules } from "@/lib/module-switches";
import { mayPa } from "@/lib/payadv/context";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

/** The tabs, plus the Payment Desk tab for someone whose organisation role (not an ERP permission) lets them set it up. */
async function Tabs() {
  await connection();
  // Settings > Modules: a switched-off module's tab is hidden (the ones gated by its own permissions go by themselves).
  const off = await switchedOffModules();
  const paSetup = !off.includes("payment-desk") && !!(await mayPa(["org.settings", "org.users", "org.workflows", "org.audit"]));
  const hidden = [...(off.includes("admin") ? ["/settings/admin"] : []), ...(off.includes("meals") ? ["/settings/meals"] : []), ...(off.includes("crm") ? ["/settings/crm"] : []), ...(off.includes("quotations") ? ["/settings/quotations"] : []), ...(off.includes("projects") ? ["/settings/projects"] : []), ...(off.includes("purchase") ? ["/settings/purchase"] : [])];
  return <SettingsTabs paSetup={paSetup} hidden={hidden} />;
}

/**
 * Every Settings page checks its own permission too. payadv.access lets in a Payment Desk organisation administrator whose rights come
 * from the organisation's own roles; the Payment Desk set-up pages check those roles.
 */
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AreaGate perm={[...SETTINGS_PERMS, "payadv.access"]} area="Settings">
      <div className="mx-auto max-w-5xl">
        <Suspense fallback={<SettingsTabs />}>
          <Tabs />
        </Suspense>
        {children}
      </div>
    </AreaGate>
  );
}
