"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { savePurchaseBandsAction, savePurchaseEmergencyLimitAction, savePurchaseLimitsAction, savePurchaseNumberAction } from "@/lib/actions/purchase-settings";
import { NUMBER_TOKENS } from "@/lib/purchase/numbers";
import type { PurchaseSettingsValues, SeriesView } from "@/lib/purchase/views";
import { COUNTER_RESETS, COUNTER_RESET_LABEL, COUNTER_SCOPES, COUNTER_SCOPE_LABEL } from "@/lib/quotes/number";
import { typedNumber } from "@/lib/quotes/strict-number";

const TOKEN_HINT = `Pieces you can use: ${NUMBER_TOKENS.join(" ")}.`;

function SeriesCard({ s }: { s: SeriesView }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ prefix: s.prefix, pattern: s.pattern, scope: s.scope, reset: s.reset });
  return (
    <div className="rounded-xl border p-4">
      <h3 className="mb-3 font-semibold capitalize">{s.label} number</h3>
      {s.notice ? <p className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{s.notice}</p> : <p className="mb-3 text-sm text-emerald-800">Ready: numbers are being given.</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled label="Prefix">
          <Input value={v.prefix} maxLength={20} onChange={(e) => setV({ ...v, prefix: e.target.value })} />
        </Labelled>
        <Labelled label="Number pattern" hint={TOKEN_HINT}>
          <Input value={v.pattern} maxLength={80} onChange={(e) => setV({ ...v, pattern: e.target.value })} />
        </Labelled>
        <Labelled label="How the running number counts">
          <select className={selectCls} value={v.scope} onChange={(e) => setV({ ...v, scope: e.target.value })}>
            <option value="">Choose...</option>
            {COUNTER_SCOPES.map((x) => (
              <option key={x} value={x}>
                {COUNTER_SCOPE_LABEL[x]}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled label="When the running number starts again">
          <select className={selectCls} value={v.reset} onChange={(e) => setV({ ...v, reset: e.target.value })}>
            <option value="">Choose...</option>
            {COUNTER_RESETS.map((x) => (
              <option key={x} value={x}>
                {COUNTER_RESET_LABEL[x]}
              </option>
            ))}
          </select>
        </Labelled>
      </div>
      <Button type="button" className="mt-4" disabled={pending} onClick={() => run(() => savePurchaseNumberAction(s.series, v), "Saved.")}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </div>
  );
}

/** The four number patterns. Nothing is numbered until the pattern, how it counts and when it starts again are chosen. */
export function PurchaseNumbers({ values }: { values: PurchaseSettingsValues }) {
  return (
    <Panel title="Numbers">
      <p className="mb-4 text-sm text-muted-foreground">
        Each purchase document has its own number. A number is never used twice. Until the pattern, how the running number counts and when it starts again are chosen, the document cannot be saved, and the screen says so.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        {values.series.map((s) => (
          <SeriesCard key={s.series} s={s} />
        ))}
      </div>
    </Panel>
  );
}

/** Minimum suppliers, the PCS amount, how long a request may wait, and the emergency receipt limit. */
export function PurchaseLimits({ values }: { values: PurchaseSettingsValues }) {
  const { pending, run } = useAct();
  const [v, setV] = useState({ minSuppliers: String(values.minSuppliers), pcsRequiredAbove: values.pcsRequiredAbove, waitDays: String(values.waitDays), contractWarnFirstDays: String(values.contractWarnFirstDays), contractWarnSecondDays: String(values.contractWarnSecondDays) });
  const [emergency, setEmergency] = useState(String(values.emergencyLimit));
  return (
    <Panel title="Limits">
      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled label="Fewest suppliers to compare" hint="A PCS with fewer needs a written reason. From 1 to 3.">
          <Input inputMode="numeric" value={v.minSuppliers} maxLength={1} onChange={(e) => setV({ ...v, minSuppliers: e.target.value })} />
        </Labelled>
        <Labelled label="A PCS is needed above (Rs)" hint="Empty means no amount is set, so an order can be made from an approved request without a PCS.">
          <Input inputMode="decimal" value={v.pcsRequiredAbove} maxLength={20} onChange={(e) => setV({ ...v, pcsRequiredAbove: e.target.value })} />
        </Labelled>
        <Labelled label="A request may wait (days)" hint="After this many days with no answer, the request shows as waiting too long and the Purchase team and the requester get a notice.">
          <Input inputMode="numeric" value={v.waitDays} maxLength={2} onChange={(e) => setV({ ...v, waitDays: e.target.value })} />
        </Labelled>
        <Labelled label="First warning before an agreement ends (days)" hint="The Purchase team and the head of the department are told this many days before a vendor agreement's last day. Whole days, 1 to 365.">
          <Input inputMode="numeric" value={v.contractWarnFirstDays} maxLength={3} onChange={(e) => setV({ ...v, contractWarnFirstDays: e.target.value })} />
        </Labelled>
        <Labelled label="Second warning (days)" hint="Told again this many days before. It must be closer to the end than the first warning, so a smaller number.">
          <Input inputMode="numeric" value={v.contractWarnSecondDays} maxLength={3} onChange={(e) => setV({ ...v, contractWarnSecondDays: e.target.value })} />
        </Labelled>
      </div>
      <Button type="button" className="mt-4" disabled={pending} onClick={() => run(() => savePurchaseLimitsAction({ minSuppliers: typedNumber(v.minSuppliers), pcsRequiredAbove: v.pcsRequiredAbove, waitDays: typedNumber(v.waitDays), contractWarnFirstDays: typedNumber(v.contractWarnFirstDays), contractWarnSecondDays: typedNumber(v.contractWarnSecondDays) }), "Saved.")}>
        {pending ? "Saving…" : "Save limits"}
      </Button>
      <div className="mt-6 border-t pt-4">
        <Labelled label="Emergency goods receipt limit (Rs)" hint="The largest receipt that may be taken in without a purchase order, against an approval. Above it, the receipt is refused. This is the same value as in Settings > Organisation.">
          <Input inputMode="numeric" value={emergency} maxLength={9} onChange={(e) => setEmergency(e.target.value)} />
        </Labelled>
        <Button type="button" variant="outline" className="mt-4" disabled={pending} onClick={() => run(() => savePurchaseEmergencyLimitAction(typedNumber(emergency, 2)), "Saved.")}>
          Save emergency limit
        </Button>
      </div>
    </Panel>
  );
}

type BandRow = PurchaseSettingsValues["bands"][number] & { key: string };

/** The Approval Form's amount bands. Shown on a request as guidance. They start empty: ACDRI's bands are written here, not in the program. */
export function PurchaseBands({ values }: { values: PurchaseSettingsValues }) {
  const { pending, run } = useAct();
  const [rows, setRows] = useState<BandRow[]>(() => values.bands.map((b) => ({ ...b, key: b.id })));
  const [next, setNext] = useState(1);
  const edit = (key: string, patch: Partial<BandRow>) => setRows((x) => x.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <Panel title="Approval bands (guidance)">
      <p className="mb-4 text-sm text-muted-foreground">
        The amount bands of the Approval Form: for each, how the purchase is approved and who signs. They are shown on a purchase request as guidance. They do not decide who approves: that is the approval table (Settings &gt; Organisation). Leave the upper amount empty for &ldquo;and above&rdquo;.
      </p>
      {!rows.length ? <p className="mb-4 text-sm text-muted-foreground">No bands yet.</p> : null}
      <ul className="flex flex-col gap-4">
        {rows.map((r, i) => (
          <li key={r.key} className="rounded-xl border p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium text-muted-foreground">Band {i + 1}</span>
              <Button type="button" variant="ghost" size="sm" aria-label={`Remove band ${i + 1}`} onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))}>
                <Trash2 aria-hidden /> Remove
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Labelled label="From (Rs)">
                <Input inputMode="decimal" value={r.from} maxLength={20} onChange={(e) => edit(r.key, { from: e.target.value })} />
              </Labelled>
              <Labelled label="Up to, not including (Rs)">
                <Input inputMode="decimal" value={r.to} maxLength={20} onChange={(e) => edit(r.key, { to: e.target.value })} />
              </Labelled>
              <Labelled label="How it is approved" className="sm:col-span-2">
                <textarea className={textareaCls} rows={2} maxLength={200} value={r.method} onChange={(e) => edit(r.key, { method: e.target.value })} />
              </Labelled>
              <Labelled label="Who signs" className="sm:col-span-2">
                <textarea className={textareaCls} rows={2} maxLength={500} value={r.signatories} onChange={(e) => edit(r.key, { signatories: e.target.value })} />
              </Labelled>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setRows((x) => [...x, { id: "", key: `new-${next}`, from: "0", to: "", method: "", signatories: "" }]);
            setNext((n) => n + 1);
          }}
        >
          <Plus aria-hidden /> Add a band
        </Button>
        <Button type="button" disabled={pending} onClick={() => run(() => savePurchaseBandsAction(rows.map(({ from, to, method, signatories }) => ({ from, to, method, signatories }))), "Saved.")}>
          {pending ? "Saving…" : "Save bands"}
        </Button>
      </div>
    </Panel>
  );
}
