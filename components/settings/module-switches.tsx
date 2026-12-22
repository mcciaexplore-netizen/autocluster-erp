"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { saveModulesAction } from "@/lib/actions/modules";
import { MODULE_NEEDS, MODULES, moduleReplaceNote, moduleSetProblem, PRESETS, type ModuleKey } from "@/lib/modules";

/** Settings > Modules: one switch per module, the ready-made sets, and Save. */
export function ModuleSwitches({ off }: { off: ModuleKey[] }) {
  const [on, setOn] = useState<Set<ModuleKey>>(new Set(MODULES.map((m) => m.key).filter((k) => !off.includes(k))));
  const [pending, start] = useTransition();
  const saved = new Set(MODULES.map((m) => m.key).filter((k) => !off.includes(k)));
  const changed = MODULES.some((m) => on.has(m.key) !== saved.has(m.key));
  const toggle = (k: ModuleKey, v: boolean) => {
    const n = new Set(on);
    if (v) n.add(k);
    else n.delete(k);
    setOn(n);
  };
  // Quotations and Organisation go live together, and Invoicing and Orders & Billing never both run. The rules are checked when Save is pressed,
  // on the set being saved (so both can be switched on in one save, in any order), and again by the server. Nothing is refused while the
  // switches are being moved.
  const save = () => {
    const problem = moduleSetProblem([...on], [...saved]);
    if (problem) return void toast.error(problem);
    start(async () => {
      const r = await saveModulesAction([...on]);
      if (r.ok) toast.success("Modules saved. Menus update on the next page.");
      else toast.error(r.message);
    });
  };
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
        <h2 className="font-semibold text-primary">Ready-made sets</h2>
        <ul className="flex flex-col gap-3">
          {PRESETS.map((p) => (
            <li key={p.key} className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">{p.label}</p>
                <p className="text-sm text-muted-foreground">{p.description}</p>
              </div>
              <Button type="button" variant="outline" onClick={() => setOn(new Set(p.on))}>Use this set</Button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">A set only fills in the switches below. Nothing changes until you save.</p>
      </section>
      <section className="rounded-2xl border bg-card">
        <ul className="divide-y">
          {MODULES.map((m) => (
            <li key={m.key} className="flex items-center justify-between gap-4 p-4">
              <label htmlFor={`module-${m.key}`} className="min-w-0 cursor-pointer">
                <span className="block font-medium">{m.label}</span>
                <span className="block text-sm text-muted-foreground">{m.description}</span>
                {MODULE_NEEDS[m.key] ? <span className="block text-xs text-muted-foreground">Goes live together with {MODULES.find((x) => x.key === MODULE_NEEDS[m.key])?.label}: it can&apos;t be on while that is off.</span> : null}
                {moduleReplaceNote(m.key) ? <span className="block text-xs text-muted-foreground">{moduleReplaceNote(m.key)}</span> : null}
              </label>
              <Switch id={`module-${m.key}`} checked={on.has(m.key)} onCheckedChange={(v) => toggle(m.key, v)} />
            </li>
          ))}
          <li className="flex items-center justify-between gap-4 p-4">
            <span className="min-w-0">
              <span className="block font-medium">Settings</span>
              <span className="block text-sm text-muted-foreground">Always on.</span>
            </span>
            <Switch checked disabled aria-label="Settings is always on" />
          </li>
        </ul>
      </section>
      <div className="flex items-center gap-3">
        <Button type="button" onClick={save} disabled={pending || !changed}>{pending ? "Saving…" : "Save"}</Button>
        {changed ? <span className="text-sm text-muted-foreground">Not saved yet.</span> : null}
      </div>
    </div>
  );
}
