"use client";

import { Building2, CalendarClock, Check, Factory, FileText, ListChecks, Pause, Play, RotateCcw, ScrollText, ShieldAlert, XCircle } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { Labelled, Panel } from "@/components/quotations/ui";
import { ProjectInvoicingPanel } from "@/components/invoicing/project-panel";
import { ProjectLabPanel } from "@/components/lab/project-lab-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PartsList } from "@/components/common/parts-list";
import { askCancelProjectAction, holdProjectAction, markStepDoneAction, moveStepBackAction, resumeProjectAction, setOutsourcedAction, setPromiseDateAction, untickStepAction } from "@/lib/actions/projects";
import { CONFIRMATION_KINDS, type ConfirmationKind } from "@/lib/crm/stage-asks";
import { formatDate } from "@/lib/format";
import { REASON_MAX } from "@/lib/reason";
import type { ProjectPage } from "@/lib/projects-data";
import { PROJECT_KIND_LABEL } from "@/lib/projects/timeline";
import { cn } from "@/lib/utils";
import { ProjectMaterialPanel } from "./project-material-panel";
import { ProjectPlanPanel } from "./project-plan-panel";
import { FormDialog, PromiseTag, STATUS_TAG, stamp, Tag, useAct } from "./ui";

/** One project: the promise date at the top, its steps, the timeline from enquiry to payment, the plans, material in, challans and delivery. */
export function ProjectView({ data }: { data: ProjectPage }) {
  const p = data.project;
  const st = STATUS_TAG[p.status] ?? STATUS_TAG.ACTIVE;
  return (
    <div className="flex flex-col gap-5">
      {p.status === "CANCELLED" ? (
        <div role="status" className="flex items-start gap-2 rounded-2xl border border-neutral-300 bg-neutral-100 p-4 text-neutral-900">
          <XCircle className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            <strong>This project was cancelled.</strong> {p.cancelReason ? <>Reason: {p.cancelReason}</> : null}
          </p>
        </div>
      ) : null}
      {p.status === "ON_HOLD" ? (
        <div role="status" className="flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <Pause className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            <strong>This project is on hold.</strong> {p.holdReason ? <>Reason: {p.holdReason}</> : null} Steps can&apos;t be marked done until it is resumed.
          </p>
        </div>
      ) : null}
      {data.cancelRequest ? (
        <div role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          A request to cancel this project is waiting for approval (the AGM, then the MD).{" "}
          <Link href="/my-approvals" className="font-medium underline underline-offset-4">
            See My approvals
          </Link>
        </div>
      ) : null}
      <Header data={data} statusLabel={st.label} statusTone={st.tone} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Steps data={data} />
        <Timeline data={data} />
      </div>
      <ProjectPlanPanel data={data} />
      {data.parts.length ? (
        <section className="rounded-2xl border bg-card p-5" aria-label="Who does each part">
          <h2 className="mb-1 font-title text-lg text-primary">Who does each part</h2>
          <p className="mb-3 text-sm text-muted-foreground">In-house parts go through Planning and the lab. The vendor&apos;s parts go through the vendor&apos;s purchase order, challan out and the goods receipt. Both can run at the same time.</p>
          <PartsList parts={data.parts} />
        </section>
      ) : null}
      {data.lab ? <ProjectLabPanel lab={data.lab} projectId={data.project.id} /> : null}
      {data.invoicing ? <ProjectInvoicingPanel data={data.invoicing} projectId={data.project.id} /> : null}
      <ProjectMaterialPanel data={data} />
    </div>
  );
}

function Header({ data, statusLabel, statusTone }: { data: ProjectPage; statusLabel: string; statusTone: Parameters<typeof Tag>[0]["tone"] }) {
  const p = data.project;
  const { pending, run } = useAct();
  const [dialog, askReason] = useAskReason();
  const [promiseOpen, setPromiseOpen] = useState(false);
  const [date, setDate] = useState(p.promiseDate ?? "");
  const [why, setWhy] = useState("");
  const via = p.confirmedVia ? CONFIRMATION_KINDS[p.confirmedVia as ConfirmationKind] : null;
  const open = p.status === "ACTIVE" || p.status === "ON_HOLD";

  const savePromise = () =>
    run(
      () => setPromiseDateAction(p.id, date, why),
      "Promise date saved.",
      () => {
        setPromiseOpen(false);
        setWhy("");
      },
    );
  const toggleHold = async () => {
    const hold = p.status === "ACTIVE";
    const reason = await askReason({ title: hold ? "Put this project on hold" : "Resume this project", confirmLabel: hold ? "Put on hold" : "Resume" });
    if (reason) run(() => (hold ? holdProjectAction(p.id, reason) : resumeProjectAction(p.id, reason)), hold ? "The project is on hold." : "The project is active again.");
  };
  const toggleOutsourced = async () => {
    const reason = await askReason({ title: p.isOutsourced ? "Mark this as an in-house job" : "Mark this as an outsourced job", description: p.isOutsourced ? "The outsourced steps are left out of this project." : "The outsourced steps (Vendor PO, challan out, work at the vendor, GRN and challan in) are added." });
    if (reason) run(() => setOutsourcedAction(p.id, !p.isOutsourced, reason), "Saved.");
  };
  const askCancel = async () => {
    const reason = await askReason({ title: "Ask to cancel this project", description: "The AGM and then the MD decide. The project carries on until it is approved.", confirmLabel: "Ask for approval" });
    if (reason) run(() => askCancelProjectAction(p.id, reason), "Asked. It waits for the AGM and the MD.");
  };

  return (
    <section className="rounded-2xl border bg-card p-5" aria-label="Project summary">
      {dialog}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-title text-2xl text-primary">Project {p.ref}</h2>
          <p className="mt-1 text-lg font-medium">{p.company}</p>
          <p className="text-sm text-muted-foreground">
            Enquiry{" "}
            <Link href={`/crm/enquiries/${p.leadId}`} className="font-medium text-primary underline-offset-4 hover:underline">
              {p.leadNo}
            </Link>{" "}
            - {p.title}
            {p.quotationId ? (
              <>
                {" "}
                · Accepted quotation{" "}
                <Link href={`/quotations/${p.quotationId}`} className="font-medium text-primary underline-offset-4 hover:underline">
                  {p.ref}
                </Link>
              </>
            ) : (
              <> · No quotation accepted yet (the project is named after the enquiry until one is)</>
            )}
          </p>
        </div>
        <div className="rounded-2xl border-2 border-primary/30 bg-secondary/50 px-5 py-3 text-center" aria-label="Promise date">
          <p className="text-sm font-medium text-muted-foreground">Promise date</p>
          <p className="font-title text-2xl text-primary">{p.promiseDate ? formatDate(p.promiseDate) : "Not set"}</p>
          <div className="mt-1 flex justify-center">
            <PromiseTag promise={p.promise} />
          </div>
          {data.can.edit && open ? (
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setPromiseOpen(true)}>
              <CalendarClock className="size-4" aria-hidden /> {p.promiseDate ? "Change date" : "Set date"}
            </Button>
          ) : null}
        </div>
      </div>
      <dl className="mt-4 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Status">
          <Tag tone={statusTone}>{statusLabel}</Tag>
        </Fact>
        <Fact label="In-house or outsourced">
          {p.isOutsourced ? (
            <Tag tone="info">
              <Factory className="mr-1 size-3" aria-hidden /> {data.parts.some((x) => !x.withVendor) ? "Partly outsourced" : "Outsourced"}
            </Tag>
          ) : (
            "In-house"
          )}
        </Fact>
        <Fact label="Now at">
          {p.currentStep ?? "No steps"}
          {p.columnName ? <span className="text-muted-foreground"> (column: {p.columnName})</span> : null}
        </Fact>
        <Fact label="Departments">
          <span className="inline-flex flex-wrap gap-1">
            {p.deptCodes.length
              ? p.deptCodes.map((d) => (
                  <Tag key={d}>
                    <Building2 className="mr-1 size-3" aria-hidden /> {d}
                  </Tag>
                ))
              : "None"}
          </span>
        </Fact>
        <Fact label="HOD">{p.hodNames.length ? p.hodNames.join(", ") : "Not set (Settings > Organisation)"}</Fact>
        <Fact label="With">{p.ownerName ?? "Not assigned"}</Fact>
        <Fact label="Confirmed by">{via ?? "Not recorded"}</Fact>
        <Fact label="Confirmation note">{p.confirmedNote ?? "-"}</Fact>
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
        <HistoryButton kind="project" id={p.id} name={`Project ${p.ref}`} />
        {data.can.edit && (p.status === "ACTIVE" || p.status === "ON_HOLD") ? (
          <>
            <Button type="button" variant="outline" disabled={pending} onClick={toggleHold}>
              {p.status === "ACTIVE" ? (
                <>
                  <Pause className="size-4" aria-hidden /> Put on hold
                </>
              ) : (
                <>
                  <Play className="size-4" aria-hidden /> Resume
                </>
              )}
            </Button>
            <Button type="button" variant="outline" disabled={pending} onClick={toggleOutsourced}>
              <Factory className="size-4" aria-hidden /> {p.isOutsourced ? "Mark as in-house" : "Mark as outsourced"}
            </Button>
          </>
        ) : null}
        {data.can.askCancel ? (
          <Button type="button" variant="outline" disabled={pending} onClick={askCancel}>
            <XCircle className="size-4" aria-hidden /> Ask to cancel
          </Button>
        ) : null}
      </div>
      <FormDialog open={promiseOpen} onOpenChange={setPromiseOpen} title={p.promiseDate ? "Change the promise date" : "Set the promise date"} description={p.promiseDate ? "A change needs a reason. Both dates are kept in the timeline." : "The date promised to the customer."} pending={pending} onSubmit={savePromise}>
        <Labelled label="Promise date">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-11" required />
        </Labelled>
        {p.promiseDate ? (
          <Labelled label="Why is it changing?" hint="At least 5 letters. It is kept in the history.">
            <textarea className="min-h-20 w-full rounded-xl border border-input bg-card px-3.5 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" value={why} maxLength={REASON_MAX + 100} onChange={(e) => setWhy(e.target.value)} />
          </Labelled>
        ) : null}
      </FormDialog>
    </section>
  );
}

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div>
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="font-medium">{children}</dd>
  </div>
);

function Steps({ data }: { data: ProjectPage }) {
  const { pending, run } = useAct();
  const [dialog, askReason] = useAskReason();
  const [doing, setDoing] = useState<{ stageId: string; name: string } | null>(null);
  const [note, setNote] = useState("");
  const p = data.project;
  const untick = async (stageId: string, name: string) => {
    const reason = await askReason({ title: `Untick “${name}”`, description: "Only this step opens again. It is not ticked by itself after this: its owner ticks it.", confirmLabel: "Untick" });
    if (reason) run(() => untickStepAction(p.id, stageId, reason), "Unticked.");
  };
  const back = async (stageId: string, name: string) => {
    const reason = await askReason({ title: `Move back to “${name}”`, description: "This step and every step after it become pending again.", confirmLabel: "Move back" });
    if (reason) run(() => moveStepBackAction(p.id, stageId, reason), "Moved back.");
  };
  return (
    <Panel title="Steps" icon={ListChecks}>
      {dialog}
      {!data.steps.length ? (
        <p className="text-sm text-muted-foreground">This project has no steps. An admin chooses the steps of the board in Settings &gt; Projects.</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {data.steps.map((s, i) => (
            <li key={s.stageId} className={cn("flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3", s.isCurrent && "border-primary bg-secondary/60", s.status === "DONE" && "bg-emerald-50/50")}>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  <span className="text-sm text-muted-foreground">{i + 1}.</span>
                  {s.status === "DONE" ? <Check className="size-4 text-emerald-700" aria-label="Done" /> : null}
                  {s.name}
                  {s.outsourcedOnly ? <Tag tone="info">Outsourced job</Tag> : null}
                  {s.isCurrent ? <Tag tone="soon">Now</Tag> : null}
                </p>
                <p className="text-sm text-muted-foreground">
                  {s.columnName ? `${s.columnName} · ` : ""}Owner: {s.ownerLabel}
                  {s.status === "DONE" && s.doneAt ? ` · ${s.automatic ? "Ticked automatically" : `Done by ${s.doneByName ?? "someone"}`}, ${stamp(s.doneAt)}` : ""}
                  {s.note ? ` · ${s.note}` : ""}
                </p>
              </div>
              {s.mayAct ? (
                s.status === "DONE" ? (
                  <div className="flex flex-wrap gap-2">
                    {s.automatic ? (
                      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => untick(s.stageId, s.name)}>
                        Untick
                      </Button>
                    ) : null}
                    <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => back(s.stageId, s.name)}>
                      <RotateCcw className="size-4" aria-hidden /> Move back to here
                    </Button>
                  </div>
                ) : s.byInvoicing ? (
                  <p className="text-sm text-muted-foreground">Ticked from the Invoicing section below.</p>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                      setNote("");
                      setDoing({ stageId: s.stageId, name: s.name });
                    }}
                  >
                    <Check className="size-4" aria-hidden /> Mark done
                  </Button>
                )
              ) : null}
            </li>
          ))}
        </ol>
      )}
      <p className="mt-3 text-xs text-muted-foreground">Only the owner of a step marks it done or moves it back. Vendor PO, Work at the vendor, GRN, Sales Order, Invoice and Payment Follow-up are ticked automatically when that work is complete, and their owner can untick them. Invoice waits until the whole order is billed.</p>
      <FormDialog
        open={!!doing}
        onOpenChange={(o) => !o && setDoing(null)}
        title={`Mark “${doing?.name ?? ""}” done`}
        description="Your name and the time are kept."
        submitLabel="Mark done"
        pending={pending}
        onSubmit={() => doing && run(() => markStepDoneAction(p.id, doing.stageId, note), "Marked done.", () => setDoing(null))}
      >
        <Labelled label="A note (optional)">
          <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className="h-11" />
        </Labelled>
      </FormDialog>
    </Panel>
  );
}

function Timeline({ data }: { data: ProjectPage }) {
  return (
    <Panel title="Timeline: enquiry to payment" icon={ScrollText}>
      {!data.timeline.length ? (
        <p className="text-sm text-muted-foreground">Nothing has happened yet.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {data.timeline.map((t, i) => (
            <li key={`${t.at}-${i}`} className={cn("rounded-xl border-l-4 bg-secondary/40 py-2 pr-3 pl-3", t.source === "CRM" ? "border-sky-400" : "border-primary", t.special && "border-red-500 bg-red-50")}>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <Tag tone={t.source === "CRM" ? "info" : "plain"}>{t.source === "CRM" ? "Enquiry" : (PROJECT_KIND_LABEL[t.kind] ?? "Project")}</Tag>
                {t.special ? (
                  <Tag tone="special">
                    <ShieldAlert className="mr-1 size-3" aria-hidden /> Special issue
                  </Tag>
                ) : null}
                {t.skippedAhead.length ? <Tag tone="soon">Skipped ahead</Tag> : null}
                <span className="text-muted-foreground">
                  {t.who || "Someone"} · {stamp(t.at)}
                </span>
              </p>
              <p className="mt-1 text-sm">{t.summary}</p>
              {t.skippedAhead.length ? <p className="text-sm text-muted-foreground">Done while these earlier steps were still waiting: {t.skippedAhead.join(", ")}.</p> : null}
              {t.reason ? <p className="text-sm text-muted-foreground">Reason: {t.reason}</p> : null}
              {t.promiseDate ? (
                <p className="text-sm text-muted-foreground">
                  <FileText className="mr-1 inline size-3" aria-hidden />
                  Promise date then: {formatDate(t.promiseDate)}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
