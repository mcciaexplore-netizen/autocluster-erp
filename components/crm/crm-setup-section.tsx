"use client";

import { ArrowDown, ArrowUp, CheckCircle2, ChevronDown, FileText, Plus, Settings2, Trash2, Wand2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { FileDropzone } from "@/components/common/file-dropzone";
import { Field, FormSection } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  addProjectStageAction,
  applyAcdriStagesAction,
  mapStagesAction,
  deleteProjectStageAction,
  moveProjectStageAction,
  saveCertificateAlertDaysAction,
  setNdaTemplateAction,
  setStageAsksAction,
  setStageOwnerAction,
  updateProjectStageAction,
} from "@/lib/actions/crm-setup";
import type { getCrmSetup } from "@/lib/crm-m3-data";
import { GENERIC_STAGE_MAPPING } from "@/lib/crm/acdri-stages";
import { STAGE_ASKS, STAGE_ASK_KEYS } from "@/lib/crm/stage-asks";
import { STAGE_COLORS, STAGE_COLOR_KEYS, stageColor } from "@/lib/crm/stages";
import type { BlobEnv } from "@/lib/files";
import { cn } from "@/lib/utils";
import { typedNumber } from "@/lib/quotes/strict-number";

type Setup = Awaited<ReturnType<typeof getCrmSetup>>;
type CrmStage = Setup["stages"][number];
type ProjectStage = Setup["project"][number];

const PATH_LABEL = { ALL: "All projects", OUTSOURCED: "Outsourced only" } as const;
/** A person or authority level owns each step: "level:4", "user:<id>" or "none". */
const ownerValue = (s: { ownerLevel: number | null; ownerUserId: string | null }) => (s.ownerUserId ? `user:${s.ownerUserId}` : s.ownerLevel ? `level:${s.ownerLevel}` : "none");

/** Settings > CRM set-up: ACDRI's stages, who owns each step and what it asks, project steps, certificate alerts, ACDRI's NDA and Outlook. */
export function CrmSetupSection({ setup, uploadEnv }: { setup: Setup; uploadEnv: BlobEnv }) {
  const router = useRouter();
  const [dialog, confirm] = useConfirm();
  const [pending, start] = useTransition();
  const refresh = () => router.refresh();
  const act = (fn: () => Promise<{ ok: boolean; message?: string }>, done?: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.message);
      if (done) toast.success(done);
      refresh();
    });

  const addAcdri = async () => {
    const ok = await confirm({
      title: "Add ACDRI's stages?",
      description: "ACDRI's 27 steps are added: 15 stages on the enquiry board (Contacted, then \"NDA, if required\" and \"Test Request Form\" as stages of their own) and the rest on the Projects board. Nothing is deleted and no enquiry is moved. A stage you added yourself with exactly ACDRI's name is kept as it is and becomes ACDRI's stage. Pressing this again adds nothing twice. To replace New, Contacted and Negotiation, use the mapping below.",
      confirmLabel: "Add the stages",
    });
    if (!ok) return;
    start(async () => {
      const r = await applyAcdriStagesAction();
      if (!r.ok) return void toast.error(r.message);
      const d = r.data;
      const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
      const extra = [d.adopted ? `${plural(d.adopted, "stage you added", "stages you added")} kept as ACDRI's` : "", d.asksFixed ? `what is asked changed at ${plural(d.asksFixed, "stage", "stages")}` : ""].filter(Boolean);
      toast.success(`Added ${plural(d.crmAdded, "enquiry stage", "enquiry stages")} and ${plural(d.projectAdded, "project step", "project steps")}${extra.length ? `; ${extra.join("; ")}` : ""}`);
      refresh();
    });
  };

  return (
    <FormSection title="CRM set-up" description="ACDRI's 27 steps, who looks after each one, and what staff are asked at each step. Each change saves straight away." icon={<Settings2 className="size-5" />}>
      {dialog}
      <div className="flex flex-col gap-8">
        {/* Stages */}
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-semibold">CRM board: enquiry stages (steps 1 to 14, and Contacted)</h3>
            {setup.canStages ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={pending} onClick={() => addAcdri()}>
                  <Wand2 aria-hidden /> Add ACDRI&apos;s stages
                </Button>
              </div>
            ) : null}
          </div>
          <p className="mb-3 text-sm text-muted-foreground">Stages can still be added, renamed and reordered on the enquiry board. Here you choose who owns each stage and what it asks for.</p>
          <ul className="flex flex-col divide-y rounded-xl border">
            {setup.stages.map((s) => (
              <StageRow key={s.id} stage={s} setup={setup} disabled={pending || !setup.canStages} act={act} />
            ))}
          </ul>
          {setup.canStages ? <StageMapping setup={setup} disabled={pending} confirm={confirm} start={start} refresh={refresh} /> : null}
        </div>

        {/* Project steps */}
        <ProjectSteps setup={setup} disabled={pending || !setup.canStages} act={act} confirm={confirm} />

        {/* Certificates */}
        <AlertDays days={setup.certificateAlertDays} act={act} />

        {/* NDA */}
        <NdaTemplate current={setup.ndaTemplate} env={uploadEnv} act={act} />

        {/* Outlook */}
        <div>
          <h3 className="mb-1 text-lg font-semibold">Outlook inbox</h3>
          {setup.outlook.connected ? (
            <p className="flex items-center gap-2 text-sm text-emerald-800">
              <CheckCircle2 className="size-4" aria-hidden /> Connected. Staff choose which emails become enquiries in CRM &gt; Inbox.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">Not connected. CRM &gt; Inbox shows demo emails until IT adds these server settings: {setup.outlook.missing.join(", ")}. They are never shown or stored here.</p>
          )}
        </div>
      </div>
    </FormSection>
  );
}

type Act = (fn: () => Promise<{ ok: boolean; message?: string }>, done?: string) => void;

function OwnerSelect({ label, value, setup, disabled, onChange }: { label: string; value: string; setup: Setup; disabled: boolean; onChange: (v: { level: number | null; userId: string | null }) => void }) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(v) => onChange(v === "none" ? { level: null, userId: null } : v.startsWith("user:") ? { level: null, userId: v.slice(5) } : { level: Number(v.slice(6)), userId: null })}
    >
      <SelectTrigger aria-label={label} className="h-10 w-full sm:w-64">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">No owner set</SelectItem>
        {setup.levels.map((l) => (
          <SelectItem key={l.no} value={`level:${l.no}`}>
            Level {l.no}: {l.name}
            {l.holders ? "" : " (nobody yet)"}
          </SelectItem>
        ))}
        {setup.people.map((p) => (
          <SelectItem key={p.id} value={`user:${p.id}`}>
            {p.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Who owns a project step: one level or several (Issue #107: Invoice is for Level 3 and Level 11), and optionally one named person.
 * Anyone holding any ticked level, or the named person, may mark the step done.
 */
function ProjectOwnerPicker({ stage, setup, disabled, onChange }: { stage: ProjectStage; setup: Setup; disabled: boolean; onChange: (v: { levels: number[]; userId: string | null }) => void }) {
  const levels = stage.ownerLevels;
  const person = stage.ownerUserId ? setup.people.find((p) => p.id === stage.ownerUserId)?.name ?? "A named person" : null;
  const summary = [...(levels.length ? [levels.map((n) => `Level ${n}`).join(", ")] : []), ...(person ? [person] : [])].join(" and ") || "No owner set";
  const toggle = (no: number, on: boolean) => onChange({ levels: on ? [...levels, no] : levels.filter((n) => n !== no), userId: stage.ownerUserId });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled} aria-label={`Owner of ${stage.name}: ${summary}`} className="h-10 w-full justify-between gap-2 font-normal sm:w-64">
          <span className="min-w-0 truncate">{summary}</span>
          <ChevronDown aria-hidden className="size-4 shrink-0 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-96 w-80 max-w-[calc(100vw-2rem)] overflow-y-auto">
        <p className="mb-2 text-sm text-muted-foreground">Anyone who holds any ticked level can mark this step done.</p>
        <ul className="flex flex-col">
          {setup.levels.map((l) => (
            <li key={l.no}>
              <label className="flex min-h-10 items-center gap-3 text-sm wrap-anywhere">
                <Checkbox checked={levels.includes(l.no)} disabled={disabled} onCheckedChange={(c) => toggle(l.no, c === true)} aria-label={`Level ${l.no}: ${l.name}`} />
                <span className="min-w-0">
                  Level {l.no}: {l.name}
                  {l.holders ? "" : " (nobody yet)"}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <p className="mt-3 mb-1 text-sm font-medium">Or one named person as well</p>
        <Select value={stage.ownerUserId ?? "none"} disabled={disabled} onValueChange={(v) => onChange({ levels, userId: v === "none" ? null : v })}>
          <SelectTrigger aria-label={`Named person for ${stage.name}`} className="h-10 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No named person</SelectItem>
            {setup.people.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Replacing the old starter stages: each one, how many enquiries it holds, and the stage they will go to. Nothing happens until the whole
 * mapping is confirmed, and an old stage is removed only once it is empty. Every moved enquiry gets a line in its history.
 */
function StageMapping({ setup, disabled, confirm, start, refresh }: { setup: Setup; disabled: boolean; confirm: ReturnType<typeof useConfirm>[1]; start: (fn: () => Promise<void>) => void; refresh: () => void }) {
  const old = setup.stages.filter((s) => s.type === "OPEN" && !s.key);
  const targets = setup.stages.filter((s) => s.type === "OPEN" && !!s.key);
  const suggested = (s: CrmStage) => {
    const key = GENERIC_STAGE_MAPPING[s.name];
    return targets.find((t) => t.key === key)?.id ?? "";
  };
  const [choice, setChoice] = useState<Record<string, string>>({});
  const pick = (s: CrmStage) => choice[s.id] ?? suggested(s);
  if (!old.length) return null;
  if (!targets.length) {
    return (
      <p className="mt-4 rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
        Old stages: {old.map((s) => s.name).join(", ")}. Press &ldquo;Add ACDRI&apos;s stages&rdquo; first, then you can choose where their enquiries go.
      </p>
    );
  }
  const moves = old.filter((s) => pick(s)).map((s) => ({ s, to: targets.find((t) => t.id === pick(s))! }));
  const total = moves.reduce((n, m) => n + m.s.count, 0);
  const apply = async () => {
    const ok = await confirm({
      title: "Move the enquiries and remove the old stages?",
      description: (
        <span className="block">
          <span className="block">{total} {total === 1 ? "enquiry moves" : "enquiries move"}. Each one gets a line in its history. An old stage is removed only when it is empty.</span>
          <ul className="mt-2 list-disc pl-5 text-left">
            {moves.map((m) => (
              <li key={m.s.id}>
                {m.s.name} ({m.s.count}) &rarr; {m.to.name}
              </li>
            ))}
          </ul>
        </span>
      ),
      confirmLabel: "Confirm the mapping",
    });
    if (!ok) return;
    start(async () => {
      const r = await mapStagesAction(moves.map((m) => ({ fromId: m.s.id, toId: m.to.id, expected: m.s.count })));
      if (!r.ok) return void toast.error(r.message);
      toast.success(`Moved ${r.data.moved} enquir${r.data.moved === 1 ? "y" : "ies"}${r.data.removed.length ? `; removed ${r.data.removed.join(", ")}` : ""}`);
      setChoice({});
      refresh();
    });
  };
  return (
    <div className="mt-4 rounded-xl border p-3" aria-label="Replace the old stages">
      <h4 className="font-semibold">Replace the old stages</h4>
      <p className="mb-3 text-sm text-muted-foreground">
        Choose where the enquiries in each old stage go. Nothing is changed until you confirm, and a stage with enquiries is never deleted: its enquiries move first, with a line in their history.
      </p>
      <ul className="flex flex-col gap-2">
        {old.map((s) => (
          <li key={s.id} className="flex flex-col gap-2 rounded-lg border p-2 sm:flex-row sm:items-center sm:justify-between">
            <span>
              <span className="font-medium">{s.name}</span>
              <span className="ml-2 text-sm text-muted-foreground">
                {s.count} enquir{s.count === 1 ? "y" : "ies"} now
              </span>
            </span>
            <Select value={pick(s) || "keep"} disabled={disabled} onValueChange={(v) => setChoice({ ...choice, [s.id]: v === "keep" ? "" : v })}>
              <SelectTrigger aria-label={`Where ${s.name} goes`} className="h-10 w-full sm:w-72">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="keep">Leave {s.name} as it is</SelectItem>
                {targets.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    Move to {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </li>
        ))}
      </ul>
      <Button className="mt-3" size="sm" disabled={disabled || !moves.length} onClick={apply}>
        Review and confirm{moves.length ? ` (${total} ${total === 1 ? "enquiry" : "enquiries"})` : ""}
      </Button>
    </div>
  );
}

function StageRow({ stage, setup, disabled, act }: { stage: CrmStage; setup: Setup; disabled: boolean; act: Act }) {
  const canAsk = stage.type !== "LOST";
  return (
    <li className="flex flex-col gap-2 p-3 lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0 lg:w-64">
        <p className="font-medium">{stage.name}</p>
        <p className="text-xs text-muted-foreground">
          {stage.type === "WON" ? "Won stage" : stage.type === "LOST" ? "Lost stage" : "Open stage"} · {stage.count} enquir{stage.count === 1 ? "y" : "ies"}
        </p>
      </div>
      <OwnerSelect label={`Owner of ${stage.name}`} value={ownerValue(stage)} setup={setup} disabled={disabled} onChange={(v) => act(() => setStageOwnerAction(stage.id, v), "Owner saved")} />
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1 lg:w-96" disabled={disabled || !canAsk}>
        <legend className="sr-only">What {stage.name} asks for</legend>
        {canAsk
          ? STAGE_ASK_KEYS.map((k) => {
              const on = stage.asks.includes(k);
              return (
                <label key={k} className="flex min-h-9 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--primary)]"
                    checked={on}
                    onChange={() => act(() => setStageAsksAction(stage.id, on ? stage.asks.filter((a) => a !== k) : [...stage.asks, k]), "Saved")}
                  />
                  {STAGE_ASKS[k]}
                </label>
              );
            })
          : <span className="text-sm text-muted-foreground">Asks for the lost reason already.</span>}
      </fieldset>
    </li>
  );
}

function ProjectSteps({ setup, disabled, act, confirm }: { setup: Setup; disabled: boolean; act: Act; confirm: ReturnType<typeof useConfirm>[1] }) {
  const [name, setName] = useState("");
  const [path, setPath] = useState<"ALL" | "OUTSOURCED">("ALL");
  const [removing, setRemoving] = useState<ProjectStage | null>(null);
  return (
    <div>
      <h3 className="mb-1 text-lg font-semibold">Project board: steps 15 to 27</h3>
      <p className="mb-3 text-sm text-muted-foreground">What happens after an enquiry is won, from material in to payment. Steps marked “Outsourced only” are used when a vendor does the work. The Projects board itself comes in its own module; this is its list of steps.</p>
      {!setup.project.length ? <p className="mb-3 rounded-xl border border-dashed p-4 text-sm text-muted-foreground">No project steps yet. Press “Add ACDRI&apos;s stages” above, or add your own below.</p> : null}
      <ul className="flex flex-col divide-y rounded-xl border">
        {setup.project.map((p, i) => (
          <li key={p.id} className="flex flex-col gap-2 p-3 xl:flex-row xl:items-center">
            <span className={cn("hidden h-8 w-1.5 shrink-0 rounded-full xl:block", stageColor(p.color).bar)} aria-hidden />
            <Input
              aria-label={`Name of step ${i + 1}`}
              defaultValue={p.name}
              disabled={disabled}
              maxLength={80}
              className="xl:max-w-xs"
              onBlur={(e) => e.target.value.trim() !== p.name && act(() => updateProjectStageAction(p.id, { name: e.target.value }), "Renamed")}
            />
            <Select value={p.color} disabled={disabled} onValueChange={(c) => act(() => updateProjectStageAction(p.id, { color: c }))}>
              <SelectTrigger aria-label={`Colour of ${p.name}`} className="h-10 w-full sm:w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STAGE_COLOR_KEYS.map((c) => (
                  <SelectItem key={c} value={c}>
                    {STAGE_COLORS[c].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={p.path} disabled={disabled} onValueChange={(v) => act(() => updateProjectStageAction(p.id, { path: v }))}>
              <SelectTrigger aria-label={`Used by, ${p.name}`} className="h-10 w-full sm:w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PATH_LABEL).map(([k, l]) => (
                  <SelectItem key={k} value={k}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ProjectOwnerPicker stage={p} setup={setup} disabled={disabled} onChange={(v) => act(() => updateProjectStageAction(p.id, { ownerLevels: v.levels, ownerUserId: v.userId }), "Owner saved")} />
            <div className="flex items-center gap-1">
              <span className="w-16 text-xs text-muted-foreground">{p.count} project{p.count === 1 ? "" : "s"}</span>
              <Button size="icon-sm" variant="ghost" disabled={disabled || i === 0} aria-label={`Move ${p.name} up`} onClick={() => act(() => moveProjectStageAction(p.id, -1))}>
                <ArrowUp aria-hidden />
              </Button>
              <Button size="icon-sm" variant="ghost" disabled={disabled || i === setup.project.length - 1} aria-label={`Move ${p.name} down`} onClick={() => act(() => moveProjectStageAction(p.id, 1))}>
                <ArrowDown aria-hidden />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={disabled}
                aria-label={`Delete ${p.name}`}
                onClick={async () => {
                  if (p.count) return setRemoving(p);
                  if (await confirm({ title: `Delete “${p.name}”?`, description: "No project is in this step.", confirmLabel: "Delete", destructive: true })) act(() => deleteProjectStageAction(p.id, null), "Step deleted");
                }}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {!disabled ? (
        <form
          className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return void toast.error("Please enter a name for the step.");
            act(() => addProjectStageAction({ name, path }), "Step added");
            setName("");
          }}
        >
          <Field label="New project step" className="sm:w-72">
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Final inspection" />}
          </Field>
          <Select value={path} onValueChange={(v) => setPath(v as "ALL" | "OUTSOURCED")}>
            <SelectTrigger aria-label="Used by" className="h-10 w-full sm:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(PATH_LABEL).map(([k, l]) => (
                <SelectItem key={k} value={k}>
                  {l}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit">
            <Plus aria-hidden /> Add step
          </Button>
        </form>
      ) : null}
      <MoveOnDelete step={removing} steps={setup.project} onClose={() => setRemoving(null)} act={act} />
    </div>
  );
}

function MoveOnDelete({ step, steps, onClose, act }: { step: ProjectStage | null; steps: ProjectStage[]; onClose: () => void; act: Act }) {
  const [to, setTo] = useState("");
  return (
    <Dialog open={!!step} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {step ? (
          <>
            <DialogHeader>
              <DialogTitle>Delete “{step.name}”?</DialogTitle>
              <DialogDescription>
                {step.count} project{step.count === 1 ? " is" : "s are"} in this step. Choose the step {step.count === 1 ? "it" : "they"} should move to.
              </DialogDescription>
            </DialogHeader>
            <Select value={to} onValueChange={setTo}>
              <SelectTrigger aria-label="Move projects to" className="w-full">
                <SelectValue placeholder="Choose a step" />
              </SelectTrigger>
              <SelectContent>
                {steps.filter((s) => s.id !== step.id).map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={!to}
                onClick={() => {
                  act(() => deleteProjectStageAction(step.id, to), "Step deleted");
                  onClose();
                }}
              >
                Move and delete
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AlertDays({ days, act }: { days: number; act: Act }) {
  const [v, setV] = useState(String(days));
  const n = typedNumber(v);
  const bad = !Number.isInteger(n) || n < 1 || n > 365;
  return (
    <div>
      <h3 className="mb-1 text-lg font-semibold">Certificate alerts</h3>
      <p className="mb-3 text-sm text-muted-foreground">An MSME or MCCIA certificate shows a warning this many days before it runs out, and again once it has.</p>
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (bad) return void toast.error("Please enter a number of days from 1 to 365.");
          act(() => saveCertificateAlertDaysAction(n), "Saved");
        }}
      >
        <Field label="Warn this many days before" className="sm:w-60" error={bad ? "From 1 to 365 days." : undefined}>
          {(p) => <Input {...p} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} maxLength={3} />}
        </Field>
        <Button type="submit">Save</Button>
      </form>
    </div>
  );
}

function NdaTemplate({ current, env, act }: { current: Setup["ndaTemplate"]; env: BlobEnv; act: Act }) {
  return (
    <div>
      <h3 className="mb-1 text-lg font-semibold">ACDRI&apos;s NDA</h3>
      <p className="mb-3 text-sm text-muted-foreground">Staff download this to share with a customer who asks for an NDA.</p>
      {current ? (
        <p className="mb-3 flex flex-wrap items-center gap-3 text-sm">
          <FileText className="size-4" aria-hidden />
          <a href={`/api/files/${current.id}`} target="_blank" rel="noopener" className="font-medium text-primary underline-offset-4 hover:underline">
            {current.name}
          </a>
          <Button size="sm" variant="ghost" onClick={() => act(() => setNdaTemplateAction(null), "NDA removed")}>
            <Trash2 aria-hidden /> Remove
          </Button>
        </p>
      ) : (
        <p className="mb-3 text-sm text-muted-foreground">No NDA uploaded yet.</p>
      )}
      <FileDropzone env={env} multiple={false} id="nda-template" onUploaded={(f) => f[0] && act(() => setNdaTemplateAction(f[0].id), "NDA saved")} hint="PDF or Word file" />
    </div>
  );
}

