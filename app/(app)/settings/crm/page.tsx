import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaGate } from "@/components/auth/area-gate";
import { CrmGeneralForm } from "@/components/crm/crm-general-form";
import { CrmListsSection } from "@/components/crm/crm-lists-section";
import { CrmSetupSection } from "@/components/crm/crm-setup-section";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { PageHeader } from "@/components/common/page-header";
import { settingsAccess } from "@/lib/admin-data";
import { blobEnv } from "@/lib/blob";
import { getCrmLists, getCrmStages } from "@/lib/crm-data";
import { getCrmSetup } from "@/lib/crm-m3-data";
import { getSettings } from "@/lib/data";

/** Checks who is signed in and what they may see (forbidden() otherwise), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "CRM settings" };

/** Settings > CRM: everything that sets up the CRM module in one place (one tab per module). */
export default function CrmSettingsPage() {
  return (
    <AreaGate perm="settings.edit" module="crm" area="the CRM settings">
      <div className="mx-auto max-w-4xl">
        <PageHeader title="CRM" description="Enquiry numbers and messages, the lists staff choose from, ACDRI's stages and who owns each one, certificate alerts and the NDA." />
        <div className="flex flex-col gap-8">
          <Suspense fallback={<FormSkeleton />}>
            <General />
          </Suspense>
          <Suspense fallback={<FormSkeleton />}>
            <Lists />
          </Suspense>
          <Suspense fallback={<FormSkeleton />}>
            <Setup />
          </Suspense>
        </div>
      </div>
    </AreaGate>
  );
}

async function General() {
  await settingsAccess();
  const [s, stages] = await Promise.all([getSettings(), getCrmStages()]);
  return (
    <CrmGeneralForm
      orgName={s.orgName}
      stages={stages.map((st) => ({ id: st.id, name: st.name, type: st.type }))}
      initial={{
        leadPrefix: s.leadPrefix,
        leadWhatsappTemplate: s.leadWhatsappTemplate,
        leadEmailSubjectTemplate: s.leadEmailSubjectTemplate,
        leadEmailBodyTemplate: s.leadEmailBodyTemplate,
        quoteCreatedMoveToStageId: s.quoteCreatedMoveToStageId ?? "",
      }}
    />
  );
}

async function Lists() {
  await settingsAccess();
  return <CrmListsSection lists={await getCrmLists()} />;
}

async function Setup() {
  await settingsAccess();
  return <CrmSetupSection setup={await getCrmSetup()} uploadEnv={blobEnv()} />;
}
