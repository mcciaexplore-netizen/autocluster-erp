"use client";

import { Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Panel } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveOrgSettingsAction } from "@/lib/payadv/actions/organisation";
import { SETTING_FIELDS, SETTING_GROUPS, parseSettingsInput } from "@/lib/payadv/admin/settings-fields";

/** The numeric settings: how long links last, when to flag a request, row and file limits, email names. */
export function SettingsForm({ initial }: { initial: Record<string, string> }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();

  const save = () => {
    const parsed = parseSettingsInput(v);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      return void toast.error(Object.values(parsed.errors)[0]);
    }
    setErrors({});
    start(async () => {
      const r = await saveOrgSettingsAction(v);
      if (!r.ok) return void toast.error(r.message);
      toast.success(r.data.changes.length ? "Saved. It applies from now on." : "Nothing was changed.");
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-6">
      {SETTING_GROUPS.map((g) => (
        <Panel key={g.title} title={g.title} description={g.description}>
          <div className="grid gap-4 sm:grid-cols-2">
            {g.keys.map((k) => {
              const f = SETTING_FIELDS.find((x) => x.key === k)!;
              return (
                <Field key={f.key} label={f.label} helper={f.kind === "number" ? `${f.help} From ${f.min} to ${f.max} ${f.unit}.` : f.help} error={errors[f.key]}>
                  {(p) =>
                    f.kind === "number" ? (
                      <div className="flex items-center gap-2">
                        <Input {...p} type="number" inputMode="numeric" min={f.min} max={f.max} step={1} value={v[f.key] ?? ""} onChange={(e) => setV((x) => ({ ...x, [f.key]: e.target.value }))} className="max-w-32" />
                        <span className="text-sm text-muted-foreground">{f.unit}</span>
                      </div>
                    ) : (
                      <Input {...p} type={f.key === "msmeCc" ? "email" : "text"} maxLength={f.maxLength} value={v[f.key] ?? ""} onChange={(e) => setV((x) => ({ ...x, [f.key]: e.target.value }))} />
                    )
                  }
                </Field>
              );
            })}
          </div>
        </Panel>
      ))}
      <div>
        <Button size="lg" onClick={save} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save settings
        </Button>
      </div>
    </div>
  );
}
