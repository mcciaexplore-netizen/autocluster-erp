"use client";

import { Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveDocumentRulesAction } from "@/lib/payadv/actions/config";
import { MAX_DOCUMENT_COUNT, checkDocumentRule } from "@/lib/payadv/admin/document-rules";

export interface DocRuleRow {
  id: string;
  label: string;
  minCount: number;
  maxCount: number;
}
export interface DocRuleGroup {
  type: string;
  label: string;
  rules: DocRuleRow[];
}

type Draft = { label: string; min: string; max: string };
const whole = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : Number.NaN);

/** For each request type, the documents it asks for: a name, the least that must be attached and the most that may be. */
export function DocumentRulesForm({ groups }: { groups: DocRuleGroup[] }) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(groups.flatMap((g) => g.rules.map((r) => [r.id, { label: r.label, min: String(r.minCount), max: String(r.maxCount) }]))));
  const [pending, start] = useTransition();
  const edit = (id: string, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [id]: { ...d[id], ...patch } }));

  const save = () => {
    const payload: { id: string; label: string; minCount: number; maxCount: number }[] = [];
    for (const [id, d] of Object.entries(drafts)) {
      const minCount = whole(d.min);
      const maxCount = whole(d.max);
      if (Number.isNaN(minCount) || Number.isNaN(maxCount)) return void toast.error(`${d.label.trim() || "A document"}: use whole numbers for the least and the most.`);
      const checked = checkDocumentRule({ label: d.label, minCount, maxCount });
      if (!checked.ok) return void toast.error(checked.message);
      payload.push({ id, ...checked.rule });
    }
    start(async () => {
      const r = await saveDocumentRulesAction(payload);
      if (!r.ok) return void toast.error(r.message);
      toast.success(r.data.changes.length ? "Saved." : "Nothing was changed.");
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        &quot;Least&quot; is how many of that document must be attached (0 means it is optional). &quot;Most&quot; is how many may be attached, up to {MAX_DOCUMENT_COUNT}.
      </p>
      {groups.map((g) => (
        <Panel key={g.type} title={g.label}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="pr-3 pb-2 font-medium">Document</th>
                  <th className="w-24 px-3 pb-2 font-medium">Least</th>
                  <th className="w-24 pl-3 pb-2 font-medium">Most</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {g.rules.map((r) => {
                  const d = drafts[r.id];
                  return (
                    <tr key={r.id}>
                      <td className="py-2 pr-3">
                        <Input aria-label={`${g.label}: document name`} value={d.label} maxLength={80} onChange={(e) => edit(r.id, { label: e.target.value })} />
                      </td>
                      <td className="px-3 py-2">
                        <Input aria-label={`${d.label}: least`} type="number" inputMode="numeric" min={0} max={MAX_DOCUMENT_COUNT} value={d.min} onChange={(e) => edit(r.id, { min: e.target.value })} />
                      </td>
                      <td className="py-2 pl-3">
                        <Input aria-label={`${d.label}: most`} type="number" inputMode="numeric" min={1} max={MAX_DOCUMENT_COUNT} value={d.max} onChange={(e) => edit(r.id, { max: e.target.value })} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      ))}
      <div>
        <Button size="lg" onClick={save} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save documents
        </Button>
      </div>
    </div>
  );
}
