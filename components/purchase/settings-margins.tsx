"use client";

import { useState } from "react";
import { useAct } from "@/components/projects/ui";
import { Labelled, Panel } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveMarginsAction } from "@/lib/actions/purchase-contracts";
import type { MarginRow } from "@/lib/purchase/extras-views";

/**
 * The margin ACDRI adds to a vendor's cost on outsourced work, for each department (Pratik's answer 2). The PCS suggests ACDRI's charge
 * from the vendor's cost with it. An empty box means no margin is set for that department.
 */
export function PurchaseMargins({ rows }: { rows: MarginRow[] }) {
  const { pending, run } = useAct();
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((r) => [r.deptCode, r.margin])));
  return (
    <Panel title="Margin on outsourced work">
      <p className="mb-4 text-sm text-muted-foreground">
        When work is given to a vendor for a customer, ACDRI&apos;s charge is the vendor&apos;s cost plus this margin (in percent), set for each department. The price comparison statement suggests the charge from it; the
        person can still type their own. Leave a box empty for no margin.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {rows.map((r) => (
          <Labelled key={r.deptCode} label={r.deptName}>
            <Input inputMode="decimal" value={v[r.deptCode] ?? ""} maxLength={8} placeholder="not set" onChange={(e) => setV((x) => ({ ...x, [r.deptCode]: e.target.value }))} />
          </Labelled>
        ))}
      </div>
      <Button type="button" className="mt-4" disabled={pending} onClick={() => run(() => saveMarginsAction(rows.map((r) => ({ deptCode: r.deptCode, margin: v[r.deptCode] ?? "" }))), "Saved.")}>
        {pending ? "Saving…" : "Save margins"}
      </Button>
    </Panel>
  );
}
