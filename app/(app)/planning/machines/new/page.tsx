import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { FormSkeleton } from "@/components/common/form-skeleton";
import { departmentChoices } from "@/lib/org/department-choices";
import { PageHeader } from "@/components/common/page-header";
import { MachineForm } from "@/components/planning/machine-form";
import { Button } from "@/components/ui/button";
import { getMachineFormOptions } from "@/lib/planning-data";
import { EMPTY_MACHINE_FORM } from "@/lib/validation/planning";

/** Reads who is signed in (and stops with forbidden() when they may not see it), so it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Add machine" };

export default function Page() {
  return (
    <div className="mx-auto max-w-4xl">
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2">
        <Link href="/planning/machines">
          <ArrowLeft aria-hidden /> Machines
        </Link>
      </Button>
      <PageHeader title="Add machine" />
      <Suspense fallback={<FormSkeleton />}>
        <Body />
      </Suspense>
    </div>
  );
}

async function Body() {
  const options = await getMachineFormOptions();
  return <MachineForm machineId={null} initial={EMPTY_MACHINE_FORM} options={{ ...options, departments: departmentChoices(options.departments) }} />;
}
