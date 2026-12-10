"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { NativeSelect } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { WorkflowDetailStage } from "@/db/payadv/workflow-writer";
import { addStageAction, updateStageAction } from "@/lib/payadv/actions/workflows";
import type { ApproverOptions } from "@/lib/payadv/data/workflows";
import { APPROVER_MODES, APPROVER_MODE_LABELS, MAX_STAGE_NAME, STAGE_KIND_HELP, type ApproverMode } from "@/lib/payadv/workflow";

const MODE_HELP: Record<ApproverMode, string> = {
  USER: "Always the same person.",
  ROLE: "Anyone who has this role can approve. The first one to act decides.",
  REPORTING_MANAGER: "Taken from the staff roster (the submitter's reporting manager) when the request is submitted. That manager must also be a person who can sign in here.",
  DEPARTMENT_HEAD: "Taken from the Departments page (the head of the submitter's department). That head must also be a person who can sign in here.",
};

/**
 * Add an approval level, or change one. For the original steps (Recommending Authority, Received,
 * Verified, Payment) only the name can be changed, because who acts there is fixed by their meaning.
 */
export function StageDialog({
  open,
  onOpenChange,
  workflowId,
  stage,
  options,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workflowId: string;
  /** The step being changed; null to add a new approval level. */
  stage: WorkflowDetailStage | null;
  options: ApproverOptions;
  onSaved: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        {open ? <Body key={stage?.id ?? "new"} workflowId={workflowId} stage={stage} options={options} onClose={() => onOpenChange(false)} onSaved={onSaved} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Body({ workflowId, stage, options, onClose, onSaved }: { workflowId: string; stage: WorkflowDetailStage | null; options: ApproverOptions; onClose: () => void; onSaved: () => void }) {
  const typed = !!stage && stage.kind !== "APPROVAL";
  const [name, setName] = useState(stage?.name ?? "");
  const [mode, setMode] = useState<ApproverMode>((APPROVER_MODES as readonly string[]).includes(stage?.approverMode ?? "") ? (stage!.approverMode as ApproverMode) : "ROLE");
  const [memberId, setMemberId] = useState(stage?.approverMemberId ?? "");
  const [roleId, setRoleId] = useState(stage?.approverRoleId ?? "");
  const [alternateId, setAlternateId] = useState(stage?.alternateMemberId ?? "");
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const nameError = name.trim() ? undefined : "Please give this step a name.";
  const whoError = typed ? undefined : mode === "USER" && !memberId ? "Please choose the person." : mode === "ROLE" && !roleId ? "Please choose the role." : undefined;
  const sameError = !typed && mode === "USER" && memberId && alternateId === memberId ? "The alternate must be a different person from the approver." : undefined;

  const save = () => {
    setTouched(true);
    setServerError(null);
    if (nameError || whoError || sameError) return;
    start(async () => {
      const approver = typed
        ? {}
        : { approverMode: mode, approverMemberId: mode === "USER" ? memberId : null, approverRoleId: mode === "ROLE" ? roleId : null, alternateMemberId: alternateId || null };
      const r = stage ? await updateStageAction(stage.id, { name: name.trim(), ...approver }) : await addStageAction(workflowId, { name: name.trim(), ...approver });
      if (!r.ok) return void setServerError(r.message);
      toast.success(stage ? "Saved. It applies to new requests only." : "Level added. It applies to new requests only.");
      onSaved();
      onClose();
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
        <DialogTitle>{stage ? (typed ? "Rename this step" : "Change this approval level") : "Add an approval level"}</DialogTitle>
        <DialogDescription>
          {typed ? STAGE_KIND_HELP[stage.kind as keyof typeof STAGE_KIND_HELP] : STAGE_KIND_HELP.APPROVAL} Changes apply to new requests only.
        </DialogDescription>
      </DialogHeader>

      <Field label="What is this step called?" required error={touched ? nameError : undefined} helper={typed ? "Only the name can be changed. It does not change what the step does." : 'e.g. "Director approval" or "Trustee sign-off". People see "Waiting on ..." followed by this name.'}>
        {(p) => <Input {...p} value={name} maxLength={MAX_STAGE_NAME} onChange={(e) => setName(e.target.value)} autoFocus />}
      </Field>

      {typed ? null : (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-base font-medium">Who approves at this level?</legend>
            <RadioGroup value={mode} onValueChange={(v) => setMode(v as ApproverMode)} aria-label="Who approves at this level">
              {APPROVER_MODES.map((m) => (
                <label key={m} className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-secondary">
                  <RadioGroupItem value={m} className="mt-0.5" />
                  <span>
                    <span className="block font-medium">{APPROVER_MODE_LABELS[m]}</span>
                    <span className="block text-sm text-muted-foreground">{MODE_HELP[m]}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </fieldset>

          {mode === "USER" ? (
            <Field label="Person" required error={touched ? whoError : undefined}>
              {(p) => (
                <NativeSelect {...p} value={memberId} onChange={(e) => setMemberId(e.target.value)}>
                  <option value="">Choose a person</option>
                  {options.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.roles.length ? ` (${m.roles.join(", ")})` : ""}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          ) : null}
          {mode === "ROLE" ? (
            <Field label="Role" required error={touched ? whoError : undefined}>
              {(p) => (
                <NativeSelect {...p} value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                  <option value="">Choose a role</option>
                  {options.roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          ) : null}

          <Field label="Alternate approver" optional error={touched ? sameError : undefined} helper="Someone who can approve in their place, for example while they are away. They can always act at this level.">
            {(p) => (
              <NativeSelect {...p} value={alternateId} onChange={(e) => setAlternateId(e.target.value)}>
                <option value="">No alternate</option>
                {options.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.roles.length ? ` (${m.roles.join(", ")})` : ""}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        </>
      )}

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
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} {stage ? "Save" : "Add level"}
        </Button>
      </DialogFooter>
    </form>
  );
}
