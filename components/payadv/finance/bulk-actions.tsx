"use client";

import { createContext, useContext, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { runBulkAction } from "@/lib/payadv/actions/finance";
import { bulkPayable, dueFor, paymentRowError, prefillAmount, usesBasic } from "@/lib/payadv/bulk-payment-rows";
import { BULK_CHUNK_SIZE, type BulkAction, type BulkItemResult, type BulkRowError } from "@/lib/payadv/finance/bulk";

export type BulkRow = {
  id: string;
  reference: string;
  payeeName: string;
  amount: string;
  paymentMode: "NEFT" | "CASH";
  payableAmount: string | null;
  billPassedFor: string | null;
  totalPaid: string;
  /** The effective Basic amount (a Staff Reimbursement paid online has no split: its whole amount). */
  basicAmount: string | null;
  gstAmount: string | null;
  /** The request's Finance page, where the payable calculation is saved. */
  href: string;
  /** False when this person may not run the action on this row (a payment of the other kind). */
  selectable: boolean;
};

type PaymentInput = { amount: string; reference: string };

const LABELS: Record<BulkAction, { button: string; title: string; done: string }> = {
  receive: { button: "Mark received", title: "Mark as Received & In Process", done: "received" },
  verify: { button: "Mark verified", title: "Mark as Verified", done: "verified" },
  payment: { button: "Mark payment done", title: "Record payments", done: "paid" },
};
const rupees = (value: number) => `₹ ${value.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;
const paise = (value: string | number) => Math.round(Number(value) * 100);
const smallButton = "rounded-md border px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted disabled:opacity-50";
const fieldClass = "rounded-md border bg-background px-2 py-1 text-sm";

type Ctx = { action: BulkAction; limit: number; selected: Set<string>; toggle: (id: string) => void; setAll: (ids: string[]) => void; rows: BulkRow[] };
const BulkContext = createContext<Ctx | null>(null);

export function BulkRowCheckbox({ id }: { id: string }) {
  const ctx = useContext(BulkContext);
  const row = ctx?.rows.find((candidate) => candidate.id === id);
  if (!ctx || !row) return null;
  // A row with no saved payable calculation is paid on Basic (a Cash Voucher: the voucher amount). Only a row with neither stays out.
  if (ctx.action === "payment" && !bulkPayable(row)) {
    return (
      <a href={row.href} title="Payable amount not set. Open the item to set it." className="inline-block rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-amber-800 hover:underline">
        Set payable first
      </a>
    );
  }
  if (!row.selectable) return null;
  return <input type="checkbox" aria-label={`Select ${row.reference}`} checked={ctx.selected.has(id)} onChange={() => ctx.toggle(id)} />;
}

export function BulkSelectAll() {
  const ctx = useContext(BulkContext);
  if (!ctx) return null;
  const selectable = ctx.rows.filter((row) => row.selectable && (ctx.action !== "payment" || bulkPayable(row))).map((row) => row.id).slice(0, ctx.limit);
  const all = selectable.length > 0 && selectable.every((id) => ctx.selected.has(id));
  return <input type="checkbox" aria-label="Select all on this page" disabled={selectable.length === 0} checked={all} onChange={() => ctx.setAll(all ? [] : selectable)} />;
}

/**
 * Wraps the table on the tabs where one bulk step applies (Awaiting Finance Review: Mark received; Received & In Process: Mark
 * verified; Verified - Ready for Payment: Mark payment done). The server re-checks stage, permission and every payment row; this
 * collects the selection and the per-row payment input and sends it in chunks. `limit` is the organisation's bulk limit.
 */
export function BulkFinanceProvider({ action, rows, limit, children }: { action: BulkAction; rows: BulkRow[]; limit: number; children: React.ReactNode }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [payments, setPayments] = useState<Record<string, PaymentInput>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<BulkItemResult[] | null>(null);

  const byId = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const chosen = [...selected].map((id) => byId.get(id)).filter((row): row is BulkRow => Boolean(row));
  const total = chosen.reduce((sum, row) => sum + paise(row.amount), 0) / 100;
  const labels = LABELS[action];

  const ctx: Ctx = {
    action,
    limit,
    rows,
    selected,
    toggle: (id) =>
      setSelected((current) => {
        const next = new Set(current);
        const row = byId.get(id);
        if (next.has(id)) next.delete(id);
        else if (next.size < limit && row && (action !== "payment" || bulkPayable(row))) next.add(id);
        return next;
      }),
    setAll: (ids) => setSelected(new Set(ids)),
  };

  function openConfirm() {
    setError(null);
    setRowErrors({});
    setResults(null);
    if (action === "payment") {
      const initial: Record<string, PaymentInput> = {};
      // Prefill: the Due amount (payable minus paid so far; Basic when no payable calculation is saved), editable.
      for (const row of chosen) initial[row.id] = payments[row.id] ?? { amount: prefillAmount(row), reference: "" };
      setPayments(initial);
    }
    setOpen(true);
  }

  /** Browser-side copy of the server's row rules, for instant feedback. */
  function validateLocally(): Record<string, string> {
    const errors: Record<string, string> = {};
    for (const row of chosen) {
      const message = paymentRowError(row, payments[row.id] ?? { amount: "" });
      if (message) errors[row.id] = message;
    }
    return errors;
  }

  function itemsFor(list: BulkRow[]) {
    return list.map((row) =>
      action === "payment" && row.paymentMode === "NEFT"
        ? { id: row.id, amount: Number(payments[row.id].amount), ...(payments[row.id].reference.trim() ? { reference: payments[row.id].reference.trim() } : {}), expectedTotalPaid: Number(row.totalPaid).toFixed(2) }
        : { id: row.id },
    );
  }

  async function confirm() {
    if (busy) return;
    setError(null);
    if (action === "payment") {
      const local = validateLocally();
      setRowErrors(local);
      if (Object.keys(local).length) return;
    }
    setBusy(true);
    const batchId = crypto.randomUUID();
    try {
      if (action === "payment") {
        // The whole batch is checked on the server before anything is paid.
        const check = await runBulkAction({ action, batchId, dryRun: true, items: itemsFor(chosen) });
        if (!check.ok) {
          setError(check.message);
          return;
        }
        if (check.data.kind === "invalid") {
          setError("Some payments need to be corrected. Nothing was paid.");
          setRowErrors(Object.fromEntries(check.data.errors.map((rowError: BulkRowError) => [rowError.id, rowError.error])));
          return;
        }
      }
      const collected: BulkItemResult[] = [];
      for (let start = 0; start < chosen.length; start += BULK_CHUNK_SIZE) {
        const chunk = chosen.slice(start, start + BULK_CHUNK_SIZE);
        setProgress(`Processing ${Math.min(start + chunk.length, chosen.length)} of ${chosen.length}...`);
        const response = await runBulkAction({ action, batchId: crypto.randomUUID(), items: itemsFor(chunk) });
        if (response.ok && response.data.kind === "processed") collected.push(...response.data.results);
        else {
          const message = response.ok ? "Request failed. Nothing was changed for this item." : response.message;
          for (const row of chunk) collected.push({ id: row.id, reference: row.reference, outcome: "failed", message });
        }
      }
      setResults(collected);
      setSelected(new Set());
    } catch {
      setError("Network error. Some items may have been processed; reload to see their current stage.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  function close() {
    setOpen(false);
    if (results) {
      setResults(null);
      router.refresh();
    }
  }

  const emailNote =
    action === "receive"
      ? "No email is sent for Received & In Process (same as the single action)."
      : action === "verify"
        ? "Each submitter gets the usual Verified email, one per submission. NEFT items without a payable calculation will be paid on Basic with no deductions in bulk payment."
        : "Each submitter gets the usual email, one per submission: Payment Done for Cash, Payment recorded for NEFT.";
  const payTotal =
    action === "payment" ? chosen.reduce((sum, row) => sum + paise(row.paymentMode === "NEFT" ? payments[row.id]?.amount || 0 : (dueFor(row) ?? 0)), 0) / 100 : total;
  const onBasic = action === "payment" ? chosen.filter((row) => usesBasic(row)) : [];
  const counts = results
    ? { done: results.filter((r) => r.outcome === "done").length, skipped: results.filter((r) => r.outcome === "skipped").length, failed: results.filter((r) => r.outcome === "failed").length }
    : null;

  return (
    <BulkContext.Provider value={ctx}>
      {children}

      {selected.size > 0 && !open ? (
        <div className="sticky bottom-4 z-40 mx-auto flex w-fit flex-wrap items-center gap-4 rounded-lg border border-primary/20 bg-card px-5 py-3 shadow-lg">
          <p className="text-sm text-primary">
            <strong>{selected.size}</strong> selected, {rupees(total)}
            {selected.size >= limit ? ` (limit ${limit})` : ""}
          </p>
          <button type="button" onClick={() => setSelected(new Set())} className={smallButton}>
            Clear
          </button>
          <button type="button" onClick={openConfirm} className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground">
            {labels.button}
          </button>
        </div>
      ) : null}

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label={results ? "Bulk action results" : labels.title}>
          <div className={`max-h-[90vh] w-full overflow-y-auto rounded-lg bg-card p-6 shadow-xl ${action === "payment" && !results ? "max-w-5xl" : "max-w-2xl"}`}>
            {results && counts ? (
              <>
                <h3 className="font-title text-xl text-primary">Done</h3>
                <p className="mt-1 text-sm">
                  <span className="font-medium text-green-800">
                    {counts.done} {labels.done}
                  </span>
                  , <span className="font-medium text-amber-800">{counts.skipped} skipped</span>, <span className="font-medium text-red-800">{counts.failed} failed</span>.
                </p>
                <ul className="mt-3 divide-y rounded-md border text-sm">
                  {results.map((result) => (
                    <li key={result.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
                      <span className="font-medium text-primary">{result.reference}</span>
                      <span className={`text-right ${result.outcome === "done" ? "text-green-800" : result.outcome === "skipped" ? "text-amber-800" : "text-red-800"}`}>
                        {result.outcome === "done" ? "" : result.outcome === "skipped" ? "Skipped: " : "Failed: "}
                        {result.message}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-5 flex justify-end">
                  <button type="button" onClick={close} className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground">
                    Close
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 className="font-title text-xl text-primary">{labels.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  {chosen.length} submission{chosen.length === 1 ? "" : "s"}. Recorded now, by you. {emailNote}
                </p>
                {action === "payment" ? (
                  <>
                    <p className="mt-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">GST is settled separately, one by one, from each item. This records the basic payment only.</p>
                    <div className="mt-3 overflow-x-auto rounded-md border">
                      <table className="w-full min-w-[1040px] text-left text-sm">
                        <thead className="bg-muted text-xs text-muted-foreground uppercase">
                          <tr>
                            <th className="px-3 py-2">Reference</th>
                            <th className="px-3 py-2">Payee</th>
                            <th className="px-3 py-2">Mode</th>
                            <th className="px-3 py-2 text-right">Basic amount</th>
                            <th className="px-3 py-2 text-right">GST amount</th>
                            <th className="px-3 py-2 text-right">Payable</th>
                            <th className="px-3 py-2 text-right">Due</th>
                            <th className="px-3 py-2">Amount paid</th>
                            <th className="px-3 py-2">UTR / Reference (optional)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {chosen.map((row) => {
                            const input = payments[row.id] ?? { amount: "", reference: "" };
                            const set = (patch: Partial<PaymentInput>) => setPayments((current) => ({ ...current, [row.id]: { ...input, ...patch } }));
                            const payableOk = bulkPayable(row);
                            const onBasicRow = usesBasic(row);
                            const neft = row.paymentMode === "NEFT";
                            const payable = neft ? row.payableAmount : row.billPassedFor;
                            const due = dueFor(row) ?? 0;
                            const money = (value: string | null) => (value === null ? "-" : rupees(Number(value)));
                            return (
                              <tr key={row.id} className={rowErrors[row.id] ? "bg-red-50" : !payableOk ? "bg-amber-50/60" : ""}>
                                <td className="px-3 py-2 align-top font-medium text-primary">{row.reference}</td>
                                <td className="px-3 py-2 align-top">{row.payeeName}</td>
                                <td className="px-3 py-2 align-top">{neft ? "NEFT" : "Cash"}</td>
                                <td className="px-3 py-2 text-right align-top whitespace-nowrap">{money(row.basicAmount)}</td>
                                <td className="px-3 py-2 text-right align-top whitespace-nowrap">{money(row.gstAmount)}</td>
                                <td className="px-3 py-2 text-right align-top">
                                  {!payableOk ? (
                                    <span className="text-amber-800">Not set</span>
                                  ) : onBasicRow ? (
                                    <span className="text-xs text-sky-900">Not set, {neft ? "Basic" : "voucher amount"} will be used</span>
                                  ) : (
                                    <span className="whitespace-nowrap">{money(payable)}</span>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right align-top font-medium whitespace-nowrap">{payableOk ? rupees(due) : <span className="font-normal text-amber-800">Not set</span>}</td>
                                <td className="px-3 py-2 align-top">
                                  {!payableOk ? (
                                    <span className="text-xs text-amber-800">
                                      Payable amount not set.{" "}
                                      <a href={row.href} className="font-medium underline">
                                        Open to set
                                      </a>
                                    </span>
                                  ) : neft ? (
                                    <input aria-label={`Amount paid for ${row.reference}`} inputMode="decimal" value={input.amount} onChange={(event) => set({ amount: event.target.value })} className={`w-32 ${fieldClass}`} />
                                  ) : (
                                    <span title={onBasicRow ? "No Bill passed for saved: the voucher amount is used" : "Uses the saved Bill passed for Rs., same as the single action"}>{rupees(due)}</span>
                                  )}
                                  {payableOk && neft && Number(input.amount) > 0 && paise(input.amount) < paise(due) ? <div className="mt-1 text-xs text-amber-800">Partial payment</div> : null}
                                </td>
                                <td className="px-3 py-2 align-top">
                                  {neft ? (
                                    <input aria-label={`UTR or reference for ${row.reference}`} maxLength={200} value={input.reference} disabled={!payableOk} onChange={(event) => set({ reference: event.target.value })} className={`w-44 disabled:bg-muted ${fieldClass}`} />
                                  ) : (
                                    <span className="text-xs text-muted-foreground">Not needed for Cash</span>
                                  )}
                                  {rowErrors[row.id] ? <div className="mt-1 text-xs font-medium text-red-700">{rowErrors[row.id]}</div> : null}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <ul className="mt-3 max-h-72 divide-y overflow-y-auto rounded-md border text-sm">
                    {chosen.map((row) => (
                      <li key={row.id} className="flex justify-between gap-3 px-3 py-1.5">
                        <span>
                          <span className="font-medium text-primary">{row.reference}</span> <span className="text-muted-foreground">{row.payeeName}</span>
                        </span>
                        <span className="whitespace-nowrap">{rupees(Number(row.amount))}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-2 flex justify-between text-sm font-semibold text-primary">
                  <span>{action === "payment" ? "Total basic being paid (GST not included)" : "Total"}</span>
                  <span>{rupees(payTotal)}</span>
                </p>
                {onBasic.length ? (
                  <div className="mt-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                    <p className="font-medium">
                      {onBasic.length} item{onBasic.length === 1 ? " has" : "s have"} no payable calculation, paid on Basic with no deductions (no TDS)
                      {onBasic.some((row) => row.paymentMode === "CASH") ? "; Cash Vouchers on the voucher amount" : ""}:
                    </p>
                    <p className="mt-1">{onBasic.map((row) => row.reference).join(", ")}</p>
                  </div>
                ) : null}
                {error ? (
                  <p role="alert" className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                    {error}
                  </p>
                ) : null}
                {progress ? (
                  <p role="status" className="mt-3 text-sm text-muted-foreground">
                    {progress}
                  </p>
                ) : null}
                <div className="mt-5 flex justify-end gap-2">
                  <button type="button" onClick={close} disabled={busy} className={smallButton}>
                    Cancel
                  </button>
                  <button type="button" onClick={confirm} disabled={busy} className="rounded-md bg-[#2e8b57] px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                    {busy ? "Working..." : `Confirm (${chosen.length})`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </BulkContext.Provider>
  );
}
