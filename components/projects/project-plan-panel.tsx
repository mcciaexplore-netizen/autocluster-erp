"use client";

import { CalendarRange, CircleStop, Lock, MessageSquarePlus, Play, Plus, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { HistoryButton } from "@/components/common/history-button";
import { useConfirm } from "@/components/common/confirm";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addPlanNoteAction, askPlanChangeAction, changePlanAction, endTestAction, startTestAction } from "@/lib/actions/project-plans";
import { formatDate } from "@/lib/format";
import { REASON_MAX } from "@/lib/reason";
import type { PlanEntryRow, PlanSection, ProjectPage } from "@/lib/projects-data";
import { FormDialog, stamp, Tag, useAct } from "./ui";

type Draft = { op: "ADD" | "MOVE" | "REMOVE"; entry: PlanEntryRow | null; facilityId: string; activity: string; planDate: string; startsAt: string; endsAt: string; note: string; reason: string };
const blank = (op: Draft["op"], entry: PlanEntryRow | null = null): Draft => ({ op, entry, facilityId: entry?.facilityId ?? "", activity: entry?.activity ?? "", planDate: entry?.planDate ?? "", startsAt: entry?.startsAt ?? "", endsAt: entry?.endsAt ?? "", note: "", reason: "" });

/** The plan of each department for this project. The head of the department changes it; the Execution team asks; "Start test" locks it. */
export function ProjectPlanPanel({ data }: { data: ProjectPage }) {
  const open = data.project.status === "ACTIVE" || data.project.status === "ON_HOLD";
  const canNote = data.plans.some((p) => p.mayEdit || p.mayAsk || p.mayStart);
  return (
    <Panel title="Plan" icon={CalendarRange} action={canNote && open ? <NoteButton data={data} /> : null}>
      {!data.plans.length ? (
        <p className="text-sm text-muted-foreground">This project has no department you can see a plan for.</p>
      ) : (
        <div className="flex flex-col gap-5">
          {data.plans.map((s) => (
            <Section key={s.deptCode} s={s} projectId={data.project.id} />
          ))}
        </div>
      )}
      <Notes data={data} />
      <p className="mt-3 text-xs text-muted-foreground">
        Only the head of a department changes its plan, and every change has a reason. After a test starts the plan is locked. A change after that, or for a day that has passed, is a special issue: the Execution team asks, the head and the AGM approve.
      </p>
    </Panel>
  );
}

function Section({ s, projectId }: { s: PlanSection; projectId: string }) {
  const { pending, run } = useAct();
  const [dialog, confirm] = useConfirm();
  const [draft, setDraft] = useState<Draft | null>(null);
  const target = s.planId ? { planId: s.planId } : { projectId, deptCode: s.deptCode };
  const asking = s.mayAsk;
  const editing = s.mayEdit;

  const submit = () => {
    if (!draft) return;
    const change = {
      op: draft.op,
      entryId: draft.entry?.id,
      facilityId: draft.facilityId || null,
      activity: draft.activity,
      planDate: draft.planDate || undefined,
      startsAt: draft.startsAt || null,
      endsAt: draft.endsAt || null,
      note: draft.note || null,
    };
    run<unknown>(
      () => (asking ? askPlanChangeAction(target, change, draft.reason) : changePlanAction(target, change, draft.reason)),
      asking ? "Asked. It waits for approval." : "The plan was changed.",
      () => setDraft(null),
    );
  };
  const start = async () => {
    const ok = await confirm({ title: `Start the test in ${s.deptCode}?`, description: "This records today's date and time and locks the plan. After that, a change is a special issue that needs approval.", confirmLabel: "Start test" });
    if (ok) run(() => startTestAction(target), "The test has started. The plan is locked.");
  };
  const endIt = async () => {
    const ok = await confirm({ title: `End the test in ${s.deptCode}?`, description: "This records today as the day the testing ended. The job card shows it as the testing end date. It cannot be undone.", confirmLabel: "End test" });
    if (ok) run(() => endTestAction(target), "The test has ended.");
  };
  const verb = draft?.op === "ADD" ? "Add an activity" : draft?.op === "MOVE" ? "Move this activity" : "Remove this activity";

  return (
    <section className="rounded-xl border p-4" aria-label={`Plan of ${s.deptName}`}>
      {dialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 font-semibold text-primary wrap-anywhere">
          {s.deptCode} - {s.deptName}
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          {s.locked ? (
            <Tag tone="hold" className="h-auto max-w-full rounded-xl py-1 text-left whitespace-normal wrap-anywhere">
              <Lock className="mr-1 size-3 shrink-0" aria-hidden /> Test started {s.startedAt ? stamp(s.startedAt) : ""} by {s.startedByName ?? "someone"}: plan locked
            </Tag>
          ) : null}
          {s.endedAt ? (
            <Tag tone="closed" className="h-auto max-w-full rounded-xl py-1 text-left whitespace-normal wrap-anywhere">
              <CircleStop className="mr-1 size-3 shrink-0" aria-hidden /> Test ended {stamp(s.endedAt)} by {s.endedByName ?? "someone"}
            </Tag>
          ) : null}
          {s.planId ? <HistoryButton kind="project_plan" id={s.planId} name={`Plan of ${s.deptCode}`} /> : null}
          {editing ? (
            <Button type="button" size="sm" onClick={() => setDraft(blank("ADD"))}>
              <Plus className="size-4" aria-hidden /> Add activity
            </Button>
          ) : null}
          {asking ? (
            <Button type="button" size="sm" variant="outline" onClick={() => setDraft(blank("ADD"))}>
              <Plus className="size-4" aria-hidden /> {s.locked ? "Ask to add (special issue)" : "Ask to add"}
            </Button>
          ) : null}
          {s.mayEnd ? (
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={endIt}>
              <CircleStop className="size-4" aria-hidden /> End test
            </Button>
          ) : null}
          {s.mayStart ? (
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={start}>
              <Play className="size-4" aria-hidden /> Start test
            </Button>
          ) : null}
        </div>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">Head: {s.headNames.length ? s.headNames.join(", ") : "not set (Settings > Organisation)"}</p>
      {s.entries.length ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Date</th>
                <th className="py-2 pr-3 font-medium">Time</th>
                <th className="py-2 pr-3 font-medium">Facility</th>
                <th className="py-2 pr-3 font-medium">Activity</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {s.entries.map((e) => (
                <tr key={e.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 whitespace-nowrap">{formatDate(e.planDate)}</td>
                  <td className="py-2 pr-3 whitespace-nowrap">{e.startsAt ? `${e.startsAt}${e.endsAt ? ` - ${e.endsAt}` : ""}` : "-"}</td>
                  <td className="py-2 pr-3">{e.facilityName}</td>
                  <td className="py-2 pr-3">{e.activity}</td>
                  <td className="py-2 text-right whitespace-nowrap">
                    {editing || asking ? (
                      <>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(blank("MOVE", e))}>
                          {asking ? "Ask to move" : "Move"}
                        </Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(blank("REMOVE", e))}>
                          {asking ? "Ask to remove" : "Remove"}
                        </Button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">Nothing is planned yet.{editing ? "" : " The head of the department plans the activities."}</p>
      )}
      {s.waiting.length ? (
        <ul className="mt-3 flex flex-col gap-1.5 text-sm" aria-label="Changes waiting for approval">
          {s.waiting.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-1.5 text-amber-950">
              {w.special ? (
                <Tag tone="special">
                  <ShieldAlert className="mr-1 size-3" aria-hidden /> Special issue
                </Tag>
              ) : (
                <Tag tone="hold">Waiting</Tag>
              )}
              {w.summary.replace(/^Special issue: /, "")}
            </li>
          ))}
        </ul>
      ) : null}
      <FormDialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)} title={asking ? `Ask: ${verb.toLowerCase()}` : verb} description={asking ? (s.locked ? "A test has started, so this is a special issue. The head of the department and the AGM decide." : "The head of the department and the AGM decide. A change for a day that has passed is a special issue.") : "Every change needs a reason. It is kept in the history."} submitLabel={asking ? "Ask for approval" : "Save"} pending={pending} onSubmit={submit}>
        {draft && draft.op !== "REMOVE" ? (
          <>
            {draft.op === "ADD" ? (
              <Labelled label="What is planned">
                <Input value={draft.activity} maxLength={300} onChange={(e) => setDraft({ ...draft, activity: e.target.value })} className="h-11" required />
              </Labelled>
            ) : (
              <p className="text-sm">
                <strong>{draft.entry?.activity}</strong> is now on {draft.entry ? formatDate(draft.entry.planDate) : ""}.
              </p>
            )}
            <Labelled label="Facility">
              <select className={selectCls} value={draft.facilityId} onChange={(e) => setDraft({ ...draft, facilityId: e.target.value })}>
                <option value="">{s.facilities.length ? "Choose a facility" : "No facilities for this department yet"}</option>
                {s.facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                    {f.machineCode ? ` (${f.machineCode})` : ""}
                    {f.calibrationDueOn ? ` - calibration due ${formatDate(f.calibrationDueOn)}` : ""}
                  </option>
                ))}
              </select>
            </Labelled>
            <div className="grid gap-3 sm:grid-cols-3">
              <Labelled label={draft.op === "MOVE" ? "New date" : "Date"}>
                <Input type="date" value={draft.planDate} onChange={(e) => setDraft({ ...draft, planDate: e.target.value })} className="h-11" required />
              </Labelled>
              <Labelled label="From (optional)">
                <Input type="time" value={draft.startsAt} onChange={(e) => setDraft({ ...draft, startsAt: e.target.value })} className="h-11" />
              </Labelled>
              <Labelled label="To (optional)">
                <Input type="time" value={draft.endsAt} onChange={(e) => setDraft({ ...draft, endsAt: e.target.value })} className="h-11" />
              </Labelled>
            </div>
          </>
        ) : draft ? (
          <p className="text-sm">
            Remove <strong>{draft.entry?.activity}</strong> ({draft.entry ? formatDate(draft.entry.planDate) : ""}) from the plan.
          </p>
        ) : null}
        {draft ? (
          <Labelled label="Why is the plan changing?" hint="At least 5 letters. It is kept in the history.">
            <textarea className={textareaCls} value={draft.reason} maxLength={REASON_MAX + 100} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} />
          </Labelled>
        ) : null}
      </FormDialog>
    </section>
  );
}

function NoteButton({ data }: { data: ProjectPage }) {
  const { pending, run } = useAct();
  const [open, setOpen] = useState(false);
  const [heldOn, setHeldOn] = useState(data.today);
  const [note, setNote] = useState("");
  const [emailId, setEmailId] = useState("");
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <MessageSquarePlus className="size-4" aria-hidden /> Planning note
      </Button>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title="Planning negotiation note"
        description="What was agreed with the customer about the plan, with the email if there is one. Like the quotation negotiation rounds."
        pending={pending}
        onSubmit={() => run(() => addPlanNoteAction(data.project.id, { heldOn, note, emailId: emailId || null }), "The note was saved.", () => { setOpen(false); setNote(""); setEmailId(""); })}
      >
        <Labelled label="Date">
          <Input type="date" value={heldOn} onChange={(e) => setHeldOn(e.target.value)} className="h-11" required />
        </Labelled>
        <Labelled label="What was discussed">
          <textarea className={textareaCls} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} required />
        </Labelled>
        <Labelled label="Email (optional)" hint={data.emails.length ? undefined : "No emails are attached to the enquiry yet. Attach one on the enquiry page."}>
          <select className={selectCls} value={emailId} onChange={(e) => setEmailId(e.target.value)}>
            <option value="">No email</option>
            {data.emails.map((m) => (
              <option key={m.id} value={m.id}>
                {m.subject}
              </option>
            ))}
          </select>
        </Labelled>
      </FormDialog>
    </>
  );
}

function Notes({ data }: { data: ProjectPage }) {
  if (!data.notes.length) return null;
  return (
    <div className="mt-4 border-t pt-3">
      <h3 className="mb-2 font-semibold text-primary">Planning negotiation</h3>
      <ol className="flex flex-col gap-2">
        {data.notes.map((n) => (
          <li key={n.id} className="rounded-lg bg-secondary/50 px-3 py-2 text-sm">
            <p className="font-medium">
              Round {n.roundNo} · {formatDate(n.heldOn)} <span className="font-normal text-muted-foreground">· {n.by}</span>
            </p>
            <p>{n.note}</p>
            {n.emailSubject ? <p className="text-muted-foreground">Email: {n.emailSubject}</p> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
