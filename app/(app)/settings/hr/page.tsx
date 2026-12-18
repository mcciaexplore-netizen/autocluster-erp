import "@/components/hrstudio/index.css";
import "@/components/hrstudio/workspace.css";
import type { Metadata } from "next";
import { AreaGate } from "@/components/auth/area-gate";
import { PageHeader } from "@/components/common/page-header";
import { HrStudioRoot } from "@/components/hrstudio/HrStudioRoot";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "HR set-up" };

/**
 * Settings > HR: HR Studio's set-up screens (company details, departments, leave types, team access, configuration, integrations and
 * employee imports), opened in HR Studio's own set-up mode. Daily HR work stays under HR in the menu.
 */
export default function HrSetupPage() {
  return (
    <AreaGate perm="hr.setup" area="the HR set-up">
      <PageHeader title="HR set-up" description="Company details, departments, leave types, who has HR access, and HR Studio's configuration." />
      <HrStudioRoot mode="setup" />
    </AreaGate>
  );
}
