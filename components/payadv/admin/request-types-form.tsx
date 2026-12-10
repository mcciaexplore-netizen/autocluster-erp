"use client";

import { Info, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Field } from "@/components/forms/field";
import { Panel } from "@/components/payadv/admin/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { saveRequestTypesAction } from "@/lib/payadv/actions/config";
import { hasOwnSeries, previewSerial, validateRequestTypeEdits, type RequestTypeEdit } from "@/lib/payadv/admin/request-types";

/** Each request type: on / off, its name, and how its numbers start, with a live example of the next number. */
export function RequestTypesForm({ initial, financialYear }: { initial: RequestTypeEdit[]; financialYear: string }) {
  const router = useRouter();
  const [rows, setRows] = useState(initial);
  const [pending, start] = useTransition();
  const change = (type: string, patch: Partial<RequestTypeEdit>) => setRows((all) => all.map((r) => (r.type === type ? { ...r, ...patch } : r)));
  const prefixOf = (type: string) => rows.find((r) => r.type === type)?.serialPrefix ?? "";

  const save = () => {
    const checked = validateRequestTypeEdits(rows, initial);
    if (!checked.ok) return void toast.error(checked.message);
    start(async () => {
      const r = await saveRequestTypesAction(rows);
      if (!r.ok) return void toast.error(r.message);
      toast.success(r.data.changes.length ? "Saved. New numbers use the new prefix." : "Nothing was changed.");
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex gap-3 rounded-2xl border border-highlight/50 bg-highlight/10 p-4 text-sm">
        <Info className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <p>
          A new prefix only applies to numbers issued from now on. Numbers already issued keep the prefix they were given, and the digits at the end carry on counting from where they were (if the last was 0042, the next is 0043). Two types can&apos;t share a prefix.
        </p>
      </div>
      {rows.map((r) => (
        <Panel key={r.type} className={r.enabled ? undefined : "bg-secondary/40"}>
          <div className="mb-4 flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold">{initial.find((i) => i.type === r.type)?.label}</h2>
            <label className="flex items-center gap-3 text-sm font-medium">
              {r.enabled ? "On" : "Off"}
              <Switch checked={r.enabled} onCheckedChange={(on) => change(r.type, { enabled: on })} aria-label={`${r.label} is on`} />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name people see" helper="Shown on the New request page, in lists and on the PDFs.">
              {(p) => <Input {...p} value={r.label} maxLength={40} onChange={(e) => change(r.type, { label: e.target.value })} />}
            </Field>
            {hasOwnSeries(r.type) ? (
              <Field label="Number prefix" helper="Letters and digits, with / or - between parts. e.g. CASH/ACME">
                {(p) => <Input {...p} value={r.serialPrefix} maxLength={30} onChange={(e) => change(r.type, { serialPrefix: e.target.value.toUpperCase() })} className="font-mono uppercase" />}
              </Field>
            ) : (
              <p className="self-end text-sm text-muted-foreground">Numbered in the Payment Advice series when paid online and in the Cash Voucher series when paid in cash, so it has no prefix of its own.</p>
            )}
          </div>
          <p className="mt-4 rounded-xl bg-secondary px-4 py-3 text-sm">
            {hasOwnSeries(r.type) ? (
              <>
                The next number looks like <span className="font-mono font-semibold" data-testid={`preview-${r.type}`}>{previewSerial(r.serialPrefix, financialYear, 1)}</span>
              </>
            ) : (
              <>
                The next number looks like <span className="font-mono font-semibold">{previewSerial(prefixOf("PAYMENT_ADVICE"), financialYear, 1)}</span> (online) or <span className="font-mono font-semibold">{previewSerial(prefixOf("CASH_VOUCHER"), financialYear, 1)}</span> (cash)
              </>
            )}
          </p>
        </Panel>
      ))}
      <div>
        <Button size="lg" onClick={save} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Save request types
        </Button>
      </div>
    </div>
  );
}
