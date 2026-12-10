"use client";

import { Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { NativeSelect } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { createWorkflowAction } from "@/lib/payadv/actions/workflows";
import type { RequestTypeOption } from "@/lib/payadv/data/workflows";
import type { PaRequestType } from "@/lib/payadv/permissions";

/** "New workflow": a name, the kind of request, and optionally one department; it starts as the standard steps or a copy of another workflow. */
export function NewWorkflowDialog({
  types,
  departments,
  workflows,
}: {
  types: RequestTypeOption[];
  departments: { id: string; name: string }[];
  workflows: { id: string; name: string; requestType: string; departmentName: string | null }[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="lg">
          <Plus aria-hidden /> New workflow
        </Button>
      </DialogTrigger>
      <DialogContent>{open ? <Body types={types} departments={departments} workflows={workflows} onClose={() => setOpen(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

function Body({ types, departments, workflows, onClose }: { types: RequestTypeOption[]; departments: { id: string; name: string }[]; workflows: { id: string; name: string; requestType: string; departmentName: string | null }[]; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [requestType, setRequestType] = useState<PaRequestType>(types[0]?.type ?? "PAYMENT_ADVICE");
  const [departmentId, setDepartmentId] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const nameError = name.trim() ? undefined : "Please give the workflow a name.";

  const save = () => {
    setTouched(true);
    setServerError(null);
    if (nameError) return;
    start(async () => {
      const r = await createWorkflowAction({ name, requestType, departmentId: departmentId || null, copyFromWorkflowId: copyFrom || null });
      if (!r.ok) return void setServerError(r.message);
      toast.success("Workflow created. Add your approval levels below.");
      onClose();
      router.push(`/settings/payment-desk/workflows/${r.data.id}`);
    });
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <DialogHeader>
        <DialogTitle>New workflow</DialogTitle>
        <DialogDescription>
          Choose which requests it is for. A request follows the workflow of its department if there is one, otherwise the one for its kind of request. It starts with the standard steps and is switched on.
        </DialogDescription>
      </DialogHeader>
      <Field label="Name" required error={touched ? nameError : undefined} helper="e.g. Payment Advice for Projects">
        {(p) => <Input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus />}
      </Field>
      <Field label="Kind of request" required>
        {(p) => (
          <NativeSelect {...p} value={requestType} onChange={(e) => setRequestType(e.target.value as PaRequestType)}>
            {types.map((t) => (
              <option key={t.type} value={t.type}>
                {t.label}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>
      <Field label="Department" optional helper="Leave it empty for every department. A department's own workflow is used instead of the general one.">
        {(p) => (
          <NativeSelect {...p} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </NativeSelect>
        )}
      </Field>
      <Field label="Start from" optional helper="The standard steps, or a copy of the steps of a workflow you already have.">
        {(p) => (
          <NativeSelect {...p} value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
            <option value="">The standard steps</option>
            {workflows
              .filter((w) => w.requestType === requestType)
              .map((w) => (
                <option key={w.id} value={w.id}>
                  A copy of: {w.name}
                  {w.departmentName ? ` (${w.departmentName})` : ""}
                </option>
              ))}
          </NativeSelect>
        )}
      </Field>
      {serverError ? (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-medium text-destructive">
          {serverError}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Create workflow
        </Button>
      </DialogFooter>
    </form>
  );
}
