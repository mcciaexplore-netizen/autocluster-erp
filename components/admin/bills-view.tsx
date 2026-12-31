"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field } from "@/components/forms/field";
import { FormDialog, Tag, fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { addElectricityToBillAction, leaveElectricityOutAction, makeRentDraftsAction, refreshRentBillAction } from "@/lib/actions/admin-bills";
import { rupees } from "@/lib/admin/format";
import type { BillRowView, BillsPageData } from "@/lib/admin/bill-views";
import type { DraftRun } from "@/db/admin-rent-bill-writer";
import { ADM_LIMIT } from "@/lib/admin/rules";

const STATUS: Record<string, { label: string; tone: "ok" | "soon" | "cancelled" }> = {
  DRAFT: { label: "Draft", tone: "soon" },
  RAISED: { label: "Raised", tone: "ok" },
  CANCELLED: { label: "Cancelled", tone: "cancelled" },
};

/** A bill as it reads on a page: who and what, the amounts, the invoice link, the warnings, and the two ways to settle a missing electricity line. */
export function BillCard({ b, can, showTenant = true }: { b: BillRowView; can: { manage: boolean; seeInvoice: boolean }; showTenant?: boolean }) {
  const { pending, run } = useAct();
  const [leaving, setLeaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [said, setSaid] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const s = STATUS[b.status] ?? STATUS.DRAFT;
  return (
    <li className="flex flex-col gap-2 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-base font-medium wrap-anywhere">{showTenant ? `${b.tenant}, ${b.space}` : b.space}</p>
        <div className="flex flex-wrap gap-2">
          <Tag tone={s.tone}>{s.label}</Tag>
          {b.pending ? <Tag tone="late">Waiting for electricity</Tag> : null}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Rent {rupees(b.rentPaise)} · Electricity {b.pending ? "not added yet" : rupees(b.electricityPaise)}
        {b.otherPaise ? ` · Other lines ${rupees(b.otherPaise)}` : ""} · Total with tax {rupees(b.grandPaise)}
        {b.status === "RAISED" ? ` · Received ${rupees(b.receivedPaise)} · ${b.balancePaise > 0 ? `Owed ${rupees(b.balancePaise)}` : b.balancePaise < 0 ? `In credit ${rupees(-b.balancePaise)}` : "Paid"}` : ""}
      </p>
      {said.length ? (
        <ul aria-live="polite" className="list-disc pl-5 text-sm text-foreground">
          {said.map((w) => (
            <li key={w} className="wrap-anywhere">
              {w}
            </li>
          ))}
        </ul>
      ) : null}
      {b.warnings.length ? (
        <ul className="list-disc pl-5 text-sm text-amber-900">
          {b.warnings.map((w) => (
            <li key={w} className="wrap-anywhere">
              {w}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {can.seeInvoice ? (
          <Link href={`/invoicing/invoices/${b.docId}`} className="inline-flex h-11 items-center rounded-xl border px-4 text-base font-medium hover:bg-secondary">
            {b.status === "DRAFT" ? "Open the draft" : `Open ${b.number || "the invoice"}`}
          </Link>
        ) : (
          <span className="text-sm text-muted-foreground">{b.number ? `Invoice ${b.number}` : "Accounts will raise it."}</span>
        )}
        {can.manage && b.pending ? (
          <>
            <Button type="button" disabled={pending} onClick={() => run(() => addElectricityToBillAction({ billId: b.id }), "The electricity was added to the draft.")}>
              Add the electricity
            </Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setLeaving(true)}>
              Leave it out
            </Button>
          </>
        ) : null}
        {can.manage && b.status === "DRAFT" ? (
          <Button type="button" variant="outline" disabled={pending} onClick={() => setRefreshing(true)}>
            Refresh
          </Button>
        ) : null}
      </div>
      {refreshing ? (
        <FormDialog
          open
          onOpenChange={setRefreshing}
          title="Refresh this draft"
          description="Works the electricity out again from the meter readings on file now, and takes the buyer's GST number from the company as it is now."
          submitLabel="Refresh"
          pending={pending}
          onSubmit={() =>
            run(
              () => refreshRentBillAction({ billId: b.id }),
              undefined,
              (r) => {
                setSaid(r.changes.length ? [`Refreshed: ${r.changes.join("; ")}.`, ...r.kept] : ["Nothing needed changing.", ...r.kept]);
                setRefreshing(false);
              },
            )
          }
        >
          <p className="text-base">An electricity amount that was typed over by hand is replaced by what the readings give. Nothing else on the draft is changed. What changes is written on the narration. A raised bill is never changed.</p>
        </FormDialog>
      ) : null}
      {leaving ? (
        <FormDialog
          open
          onOpenChange={setLeaving}
          title="Leave the electricity out"
          description="The reason is written on the bill's narration. The bill can then be raised without an electricity line."
          submitLabel="Leave it out"
          pending={pending}
          onSubmit={() => run(() => leaveElectricityOutAction({ billId: b.id, reason }), "The electricity was left out of the draft.", () => setLeaving(false))}
        >
          <Field label="Why is the electricity not on this bill?" required helper="For example: the tenant's meter was being changed.">
            {(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={ADM_LIMIT.reason} rows={3} />}
          </Field>
        </FormDialog>
      ) : null}
    </li>
  );
}

/** `make`, `path` and `hint`: Incubation shows the same page for its incubatees (their drafts are made under its own department). */
export function BillsView({ data, make = makeRentDraftsAction, path = "/admin/bills", hint }: { data: BillsPageData; make?: typeof makeRentDraftsAction; path?: string; hint?: string }) {
  const router = useRouter();
  const { pending, run } = useAct();
  const [result, setResult] = useState<DraftRun | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-4">
        <Field label="Month" className="min-w-0 flex-1 sm:max-w-xs">
          {(p) => (
            <select {...p} className={fieldCls} value={data.month} onChange={(e) => router.push(`${path}?month=${e.target.value}`)}>
              {data.months.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        {data.can.manage ? (
          <Button type="button" disabled={pending || !!data.settingsProblem} onClick={() => run(() => make({ month: data.month }), undefined, (r) => setResult(r))}>
            {pending ? "Making the drafts…" : "Make this month's drafts"}
          </Button>
        ) : null}
        <p className="basis-full text-sm text-muted-foreground">
          {data.waiting ? `${data.waiting} agreement${data.waiting === 1 ? " has" : "s have"} no bill for this month yet.` : "Every agreement that runs in this month has its bill."} One draft is made for each agreement and month; pressing the button again makes no
          duplicate. Accounts check and raise the drafts in Invoicing.
        </p>
        {hint ? <p className="basis-full text-sm text-muted-foreground">{hint}</p> : null}
        {data.settingsProblem ? (
          <p role="alert" className="basis-full text-sm font-medium text-destructive">
            {data.settingsProblem}
          </p>
        ) : null}
      </div>
      {result ? (
        <section aria-live="polite" className="rounded-2xl border bg-card p-4">
          <h2 className="text-lg font-semibold text-primary">
            {result.made.length ? `${result.made.length} draft${result.made.length === 1 ? "" : "s"} made` : "No new draft was made"}
            {result.skipped.length ? `, ${result.skipped.length} left` : ""}
          </h2>
          {result.made.length ? (
            <p className="text-sm text-muted-foreground">
              {result.told ? "Accounts have been told that drafts are waiting." : "No notice went out to Accounts (nobody there may raise invoices yet, or it could not be saved). Please tell them the drafts are waiting."}
            </p>
          ) : null}
          {result.skipped.length ? (
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {result.skipped.map((s) => (
                <li key={s.agreementId} className="wrap-anywhere">
                  <span className="font-medium">
                    {s.tenant}, {s.space}:
                  </span>{" "}
                  {s.reason}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      {data.rows.length ? (
        <ul className="flex flex-col gap-3">
          {data.rows.map((b) => (
            <BillCard key={b.id} b={b} can={data.can} />
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border bg-card p-4 text-base text-muted-foreground">No rent bill has been made for this month yet.</p>
      )}
    </div>
  );
}
