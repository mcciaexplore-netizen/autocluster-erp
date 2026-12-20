"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useTransition } from "react";
import { createEquipmentAction } from "@/lib/actions/maintenance-equipment";
import type { NewEquipmentView } from "@/lib/maintenance/views";
import { EMPTY_EQUIPMENT, EquipmentForm, toInput } from "./equipment-form";

/** The "Add a machine" page. */
export function NewEquipment({ data }: { data: NewEquipmentView }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <Link href="/maintenance/machines" className="text-sm font-medium text-primary underline-offset-2 hover:underline">
          ← All machines
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">Add a machine</h1>
        <p className="text-muted-foreground">Add the machine first; calibrations are recorded on its page afterwards.</p>
      </div>
      {data.depts.length ? (
        <EquipmentForm
          initial={{ ...EMPTY_EQUIPMENT, deptCode: data.depts.length === 1 ? data.depts[0].code : "" }}
          depts={data.depts}
          facilities={data.facilities}
          env={data.uploadEnv}
          idPattern={data.idPattern}
          nextId={data.nextId}
          defaultInterval={data.defaultInterval}
          pending={pending}
          submitLabel="Add the machine"
          onSave={(v) =>
            start(async () => {
              const r = await createEquipmentAction(toInput(v));
              if (!r.ok) return void toast.error(r.message);
              toast.success("Machine added");
              router.push(`/maintenance/machines/${r.data.id}`);
            })
          }
        />
      ) : (
        <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">You have no department to add machines to. Ask your admin to give you one.</p>
      )}
    </div>
  );
}
