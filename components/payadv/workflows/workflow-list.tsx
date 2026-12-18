import { ArrowRight, Building2, Workflow } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/common/empty-state";
import { ActiveChip } from "@/components/payadv/admin/shared";
import type { WorkflowListItem } from "@/db/payadv/workflow-writer";
import type { WorkflowsPage } from "@/lib/payadv/data/workflows";
import { APPROVAL_STAGE_STYLE } from "@/lib/payadv/pipeline";
import { cn } from "@/lib/utils";
import { NewWorkflowDialog } from "./new-workflow-dialog";

/** The steps of a workflow as a chain: the original steps plain, the approval levels coloured, switched-off steps struck through. */
function Chain({ stages }: { stages: WorkflowListItem["stages"] }) {
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-sm" aria-label="Steps in order">
      {stages.map((s, i) => (
        <li key={s.id} className="flex items-center gap-1.5">
          {i > 0 ? <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden /> : null}
          <span className={cn("rounded-full border px-2.5 py-0.5", s.kind === "APPROVAL" ? APPROVAL_STAGE_STYLE.badge : "border-border bg-secondary text-primary", !s.isActive && "text-muted-foreground line-through opacity-70")}>
            {s.name}
            {s.isActive ? null : <span className="sr-only"> (switched off)</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Workflows grouped by kind of request; each shows whether it is for one department, whether it is on, and its steps. */
export function WorkflowList({ data }: { data: WorkflowsPage }) {
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <p className="max-w-2xl text-base text-muted-foreground">
          A request follows the workflow of its department if it has one, otherwise the workflow for its kind of request. Changes apply to new requests only: requests already in progress keep their steps.
        </p>
        <NewWorkflowDialog types={data.types} departments={data.departments} workflows={data.workflows.map((w) => ({ id: w.id, name: w.name, requestType: w.requestType, departmentName: w.departmentName }))} />
      </div>

      {data.types.map((t) => {
        const items = data.workflows.filter((w) => w.requestType === t.type);
        return (
          <section key={t.type} aria-labelledby={`wf-${t.type}`}>
            <h2 id={`wf-${t.type}`} className="mb-3 text-xl font-semibold text-primary">
              {t.label}
            </h2>
            {items.length ? (
              <ul className="flex flex-col gap-3">
                {items.map((w) => (
                  <li key={w.id}>
                    <Link href={`/settings/payment-desk/workflows/${w.id}`} className={cn("block rounded-2xl border bg-card p-4 transition hover:border-primary/40 hover:shadow-sm sm:p-5", !w.isActive && "bg-muted/40")}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-lg font-semibold">{w.name}</span>
                          <ActiveChip active={w.isActive} />
                          <span className="inline-flex items-center gap-1 rounded-full border bg-secondary px-2.5 py-0.5 text-xs font-medium text-primary">
                            <Building2 className="size-3" aria-hidden /> {w.departmentName ?? "All departments"}
                          </span>
                        </div>
                        <span className="text-sm text-muted-foreground">{w.requestsUsing ? `${w.requestsUsing} ${w.requestsUsing === 1 ? "request has" : "requests have"} used it` : "Not used yet"}</span>
                      </div>
                      <div className="mt-3">
                        <Chain stages={w.stages} />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={Workflow} title="No workflow yet" description="Requests of this kind can't be submitted until a workflow is set up and switched on." />
            )}
          </section>
        );
      })}
    </div>
  );
}
