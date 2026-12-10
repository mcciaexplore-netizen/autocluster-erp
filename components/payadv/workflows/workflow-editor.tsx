"use client";

import { ArrowDown, ArrowUp, Info, Loader2, Lock, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { Field } from "@/components/forms/field";
import { ActiveChip, Panel } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { WorkflowDetail, WorkflowDetailStage } from "@/db/payadv/workflow-writer";
import { deleteWorkflowAction, removeStageAction, renameWorkflowAction, reorderStagesAction, setWorkflowActiveAction, updateStageAction } from "@/lib/payadv/actions/workflows";
import type { ApproverOptions } from "@/lib/payadv/data/workflows";
import { APPROVAL_STAGE_STYLE } from "@/lib/payadv/pipeline";
import { STAGE_KIND_HELP, STAGE_KIND_LABELS, moveStage, stageRules, type StageDraft } from "@/lib/payadv/workflow";
import { cn } from "@/lib/utils";
import { approverSummary } from "./approver-summary";
import { StageDialog } from "./stage-dialog";

type Kind = keyof typeof STAGE_KIND_LABELS;
const isKind = (k: string): k is Kind => k in STAGE_KIND_LABELS;

const toDraft = (s: WorkflowDetailStage): StageDraft => ({
  id: s.id,
  kind: s.kind,
  name: s.name,
  isActive: s.isActive,
  approverMode: s.approverMode,
  approverMemberId: s.approverMemberId,
  approverRoleId: s.approverRoleId,
  alternateMemberId: s.alternateMemberId,
});

/**
 * The steps of one workflow, in order: the original steps (with their meaning) and the approval levels
 * the organisation added. Levels can be added, renamed, moved, switched off and on, and deleted; the
 * original steps can only be renamed. Everything is checked again on the server.
 */
export function WorkflowEditor({ workflow, typeLabel, options }: { workflow: WorkflowDetail; typeLabel: string; options: ApproverOptions }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [dialog, confirm] = useConfirm();
  const [name, setName] = useState(workflow.name);
  const [editing, setEditing] = useState<{ stage: WorkflowDetailStage | null } | null>(null);
  const [announce, setAnnounce] = useState("");

  const stages = workflow.stages;
  const drafts = stages.map(toDraft);

  const run = <T,>(fn: () => Promise<{ ok: true; data: T } | { ok: false; message: string }>, onOk?: (data: T) => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.message);
      onOk?.(r.data);
      router.refresh();
    });

  const move = (index: number, direction: "up" | "down") => {
    const next = moveStage(drafts, index, direction);
    const to = direction === "up" ? index - 1 : index + 1;
    run(
      () => reorderStagesAction(workflow.id, next.map((d) => d.id!)),
      () => setAnnounce(`Moved "${stages[index].name}" to position ${to + 1} of ${stages.length}.`),
    );
  };

  const remove = async (s: WorkflowDetailStage) => {
    const ok = await confirm({
      title: `Delete "${s.name}"?`,
      description: "New requests will no longer have this level. Requests already in progress keep it, and everything already approved stays in their history.",
      confirmLabel: "Delete level",
      destructive: true,
    });
    if (ok) run(() => removeStageAction(s.id, "delete"), () => toast.success(`Deleted "${s.name}".`));
  };

  const removeWorkflow = async () => {
    const used = workflow.requestsUsing;
    const ok = await confirm({
      title: `Delete "${workflow.name}"?`,
      description: used
        ? `${used} ${used === 1 ? "request has" : "requests have"} followed this workflow, so it will be switched off instead of deleted. They keep their steps.`
        : "No request has used it, so nothing else changes.",
      confirmLabel: used ? "Switch it off" : "Delete workflow",
      destructive: true,
    });
    if (!ok) return;
    run(
      () => deleteWorkflowAction(workflow.id),
      (r) => {
        if (r.outcome === "deleted") {
          toast.success(`Deleted "${r.name}".`);
          router.push("/settings/payment-desk/workflows");
        } else toast.success(`"${r.name}" is switched off. Requests that used it keep their steps.`);
      },
    );
  };

  return (
    <div className="flex flex-col gap-6">
      {dialog}
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>

      <div className="flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sky-950">
        <Info className="mt-0.5 size-5 shrink-0" aria-hidden />
        <p className="text-sm">
          <strong>Changes apply to new requests only.</strong> Requests already in progress keep their steps, and what has already been approved stays in their history.
        </p>
      </div>

      <Panel>
        <div className="grid gap-5 md:grid-cols-[1fr_auto] md:items-end">
          <Field label="Workflow name" required helper={`${typeLabel} · ${workflow.departmentName ? `only for the ${workflow.departmentName} department` : "for every department that has no workflow of its own"}`}>
            {(p) => (
              <div className="flex flex-wrap gap-2">
                <Input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="max-w-md" />
                <Button type="button" variant="outline" disabled={pending || !name.trim() || name.trim() === workflow.name} onClick={() => run(() => renameWorkflowAction(workflow.id, name), () => toast.success("Name saved."))}>
                  <Save aria-hidden /> Save name
                </Button>
              </div>
            )}
          </Field>
          <label className="flex items-center gap-3 rounded-xl border p-3">
            <Switch checked={workflow.isActive} disabled={pending} onCheckedChange={(on) => run(() => setWorkflowActiveAction(workflow.id, on), () => toast.success(on ? "New requests will use this workflow." : "New requests will not use this workflow."))} aria-label="Use this workflow for new requests" />
            <span>
              <span className="block font-medium">Use for new requests</span>
              <span className="block text-sm text-muted-foreground">{workflow.isActive ? "Switched on" : "Switched off"}</span>
            </span>
          </label>
        </div>
      </Panel>

      <Panel title="Steps" description="Every request goes through these steps from top to bottom. The original steps keep their meaning; add your own approval levels between them.">
        <ol className="flex flex-col gap-3">
          {stages.map((s, i) => {
            const kind: Kind = isKind(s.kind) ? s.kind : "APPROVAL";
            const rules = stageRules(workflow.requestType, drafts, i);
            return (
              <li key={s.id} className={cn("rounded-2xl border p-4", s.isActive ? "bg-card" : "border-dashed bg-muted/40")}>
                <div className="flex flex-wrap items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary font-semibold text-primary" aria-hidden>
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className={cn("text-lg font-semibold", !s.isActive && "text-muted-foreground line-through")}>{s.name}</h3>
                      <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", kind === "APPROVAL" ? APPROVAL_STAGE_STYLE.badge : "border-border bg-secondary text-primary")}>{STAGE_KIND_LABELS[kind]}</span>
                      {s.isActive ? null : <ActiveChip active={false} />}
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{kind === "APPROVAL" ? approverSummary(s) : STAGE_KIND_HELP[kind]}</p>
                    {rules.fixedBecause ? (
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Lock className="size-3" aria-hidden /> {rules.fixedBecause} It can be renamed but not moved, switched off or deleted.
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button type="button" variant="outline" size="icon-sm" disabled={pending || !rules.canMoveUp} onClick={() => move(i, "up")} aria-label={`Move "${s.name}" up`} title={rules.canMoveUp ? "Move up" : "This step can't move up"}>
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button type="button" variant="outline" size="icon-sm" disabled={pending || !rules.canMoveDown} onClick={() => move(i, "down")} aria-label={`Move "${s.name}" down`} title={rules.canMoveDown ? "Move down" : "This step can't move down"}>
                      <ArrowDown aria-hidden />
                    </Button>
                    <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setEditing({ stage: s })}>
                      <Pencil aria-hidden /> {kind === "APPROVAL" ? "Change" : "Rename"}
                    </Button>
                    {kind === "APPROVAL" ? (
                      <>
                        <label className="flex items-center gap-2 px-1.5 text-sm">
                          <Switch
                            size="default"
                            checked={s.isActive}
                            disabled={pending || (s.isActive && !rules.canDeactivate)}
                            onCheckedChange={(on) => run(() => updateStageAction(s.id, { isActive: on }), () => toast.success(on ? `"${s.name}" is switched on for new requests.` : `"${s.name}" is switched off for new requests.`))}
                            aria-label={`${s.name}: ${s.isActive ? "switch off" : "switch on"}`}
                          />
                          <span aria-hidden>{s.isActive ? "On" : "Off"}</span>
                        </label>
                        <Button type="button" variant="destructive" size="icon-sm" disabled={pending || !rules.canRemove} onClick={() => remove(s)} aria-label={`Delete "${s.name}"`} title="Delete this level">
                          <Trash2 aria-hidden />
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button type="button" size="lg" disabled={pending} onClick={() => setEditing({ stage: null })}>
            <Plus aria-hidden /> Add an approval level
          </Button>
          <p className="text-sm text-muted-foreground">It is added before the Payment step. Use the arrows to move it.</p>
        </div>
      </Panel>

      <Panel title="Delete this workflow" description={workflow.requestsUsing ? `${workflow.requestsUsing} ${workflow.requestsUsing === 1 ? "request has" : "requests have"} followed it, so it can only be switched off. They keep their steps.` : "No request has used it yet."}>
        <Button type="button" variant="outline" className="text-destructive" disabled={pending} onClick={removeWorkflow}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Trash2 aria-hidden />} {workflow.requestsUsing ? "Switch off this workflow" : "Delete this workflow"}
        </Button>
      </Panel>

      <StageDialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} workflowId={workflow.id} stage={editing?.stage ?? null} options={options} onSaved={() => router.refresh()} />
    </div>
  );
}
