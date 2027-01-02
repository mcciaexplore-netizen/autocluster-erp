"use client";

import { ExternalLink, Pencil, Plus, Receipt } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { Field } from "@/components/forms/field";
import { FormDialog, Tag, fieldCls, stamp, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { addExpenseAction, changeExpenseAction } from "@/lib/actions/admin-expenses";
import type { ExpenseRowView, ExpensesPageData } from "@/lib/admin/expense-views";
import { rupees } from "@/lib/admin/format";
import { ADM_LIMIT } from "@/lib/admin/rules";
import type { FileRef } from "@/lib/admin/views";
import { formatDate } from "@/lib/format";
import { AdminFileField } from "./file-field";
import { Section } from "./ui";

const BUILDING = "building";
const fileLink = "inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

function ExpenseDialog({ data, row, onOpenChange }: { data: ExpensesPageData; row: ExpenseRowView | null; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [space, setSpace] = useState(row ? (row.spaceId ?? BUILDING) : BUILDING);
  const [head, setHead] = useState(row?.headId ?? "");
  const [spentOn, setSpentOn] = useState(row?.spentOn ?? data.today);
  const [amount, setAmount] = useState(row ? String(row.amountPaise / 100) : "");
  const [narration, setNarration] = useState(row?.narration ?? "");
  const [file, setFile] = useState<FileRef | null>(row?.file ?? null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  // A new expense can only use a head that is in use; a row being changed also keeps its own head even if that head was switched off since.
  const heads = data.heads.filter((h) => h.isActive || h.id === row?.headId);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={row ? "Change the expense" : "Add an expense"}
      description={row ? "The old values stay in History, with your reason." : "For a space, or for the whole building. It is a record only: nothing goes on a bill."}
      submitLabel={row ? "Save the change" : "Add the expense"}
      pending={pending}
      onSubmit={() => {
        if (!head) return setError("Please choose the head of the expense.");
        if (row && reason.trim().length < 5) return setError("Please write why you are changing it (at least a few words).");
        setError(null);
        const body = { spaceId: space === BUILDING ? null : space, headId: head, spentOn, amount, narration, fileId: file?.id ?? null };
        if (row) run(() => changeExpenseAction(row.id, body, reason), "Expense saved", () => onOpenChange(false));
        else run(() => addExpenseAction(body), "Expense added", () => onOpenChange(false));
      }}
    >
      <Field label="For which space" helper="Choose the whole building for a cost that is not one space's, such as the lift or the compound.">
        {(p) => (
          <select {...p} className={fieldCls} value={space} onChange={(e) => setSpace(e.target.value)}>
            <option value={BUILDING}>Whole building (not split between spaces)</option>
            {data.spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Head" required>
        {(p) => (
          <select {...p} className={fieldCls} value={head} onChange={(e) => setHead(e.target.value)}>
            <option value="">Choose the head…</option>
            {heads.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
                {h.isActive ? "" : " (no longer in use)"}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Date of the expense" required helper="The date decides which month it is counted in. It cannot be in the future.">
        {(p) => <input {...p} type="date" value={spentOn} max={data.today} onChange={(e) => setSpentOn(e.target.value)} className={fieldCls} />}
      </Field>
      <Field label="Amount, in rupees" required>
        {(p) => <input {...p} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Narration" optional helper="What it was for.">
        {(p) => <Textarea {...p} value={narration} onChange={(e) => setNarration(e.target.value)} maxLength={ADM_LIMIT.text} rows={3} />}
      </Field>
      <AdminFileField env={data.uploadEnv} file={file} setFile={setFile} id={`expense-file-${row?.id ?? "new"}`} label="Bill or voucher" hint="A PDF or a picture, up to 50 MB." />
      {row ? (
        <Field label="Why are you changing it?" required helper="Kept in History with the old values.">
          {(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={ADM_LIMIT.reason} rows={2} />}
        </Field>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </FormDialog>
  );
}

function Totals({ data }: { data: ExpensesPageData }) {
  const t = data.totals;
  if (!t.grandPaise) return <p className="text-sm text-muted-foreground">No expense is recorded for {data.period.label}.</p>;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-lg">
        Total for {data.period.label}: <strong className="tabular-nums">{rupees(t.grandPaise)}</strong>
      </p>
      <div>
        <h3 className="mb-2 text-base font-semibold">By space</h3>
        <ul className="flex flex-col gap-2">
          {t.bySpace.map((s) => (
            <li key={s.spaceId ?? "building"} className="rounded-xl border p-3">
              <p className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium wrap-anywhere">{s.name}</span>
                <span className="font-semibold tabular-nums">{rupees(s.totalPaise)}</span>
              </p>
              <ul className="mt-1 flex flex-col gap-0.5 text-sm text-muted-foreground">
                {s.heads.map((h) => (
                  <li key={h.headId} className="flex flex-wrap justify-between gap-2">
                    <span className="wrap-anywhere">{h.name}</span>
                    <span className="tabular-nums">{rupees(h.totalPaise)}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="mb-2 text-base font-semibold">All spaces together, by head</h3>
        <ul className="flex flex-col divide-y rounded-xl border">
          {t.byHead.map((h) => (
            <li key={h.headId} className="flex flex-wrap justify-between gap-2 p-3">
              <span className="wrap-anywhere">{h.name}</span>
              <span className="font-medium tabular-nums">{rupees(h.totalPaise)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Space-wise expenses: a month's entries (or a year's totals) and the totals per space and per head. A record and a report only. */
export function ExpensesView({ data }: { data: ExpensesPageData }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ row: ExpenseRowView | null } | null>(null);
  const picked = data.period.kind === "year" ? `y:${data.period.value}` : `m:${data.period.value}`;
  const noHeads = !data.heads.some((h) => h.isActive);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-4">
        <Field label="Period" className="min-w-[12rem] flex-1 sm:max-w-xs">
          {(p) => (
            <select
              {...p}
              className={fieldCls}
              value={picked}
              onChange={(e) => {
                const [kind, value] = e.target.value.split(":");
                router.push(kind === "y" ? `/admin/expenses?year=${value}` : `/admin/expenses?month=${value}`);
              }}
            >
              <optgroup label="Months">
                {data.months.map((m) => (
                  <option key={m.value} value={`m:${m.value}`}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Financial years">
                {data.years.map((y) => (
                  <option key={y.value} value={`y:${y.value}`}>
                    {y.label}
                  </option>
                ))}
              </optgroup>
            </select>
          )}
        </Field>
        {data.can.manage ? (
          <Button type="button" disabled={noHeads} onClick={() => setDialog({ row: null })}>
            <Plus aria-hidden /> Add an expense
          </Button>
        ) : null}
        {noHeads ? (
          <p className="basis-full text-sm text-muted-foreground">
            There is no head to book an expense under yet. Whoever looks after Settings &gt; Admin adds the heads there (for example Cleaning material or Repairs).
            {data.can.manage ? (
              <>
                {" "}
                <Link href="/settings/admin" className="font-medium text-primary underline-offset-2 hover:underline">
                  Open Settings &gt; Admin
                </Link>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      <Section title={`Totals: ${data.period.label}`} hint={`${data.period.detail ? `${data.period.detail}. ` : ""}Plain totals by space and by head. A cost of the whole building is its own line and is not split between spaces.`}>
        <Totals data={data} />
      </Section>
      {data.period.kind === "year" ? (
        <Section title="Month by month" hint="Choose a month to see its entries.">
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.monthTotals.map((m) => (
              <li key={m.month} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <Link href={`/admin/expenses?month=${m.month}`} className="font-medium text-primary underline-offset-2 hover:underline">
                  {m.label}
                </Link>
                <span className="tabular-nums">{m.totalPaise ? rupees(m.totalPaise) : "—"}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : data.rows.length ? (
        <Section title={`Entries: ${data.period.label}`}>
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.rows.map((r) => (
              <li key={r.id} className="flex flex-col gap-1.5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 font-semibold wrap-anywhere">
                    {r.spaceName} <span className="font-normal text-muted-foreground">· {r.headName}</span>
                  </p>
                  <span className="flex items-center gap-2">
                    <span className="text-lg font-semibold tabular-nums">{rupees(r.amountPaise)}</span>
                    {data.can.manage ? (
                      <Button size="sm" variant="outline" onClick={() => setDialog({ row: r })}>
                        <Pencil aria-hidden /> Change
                      </Button>
                    ) : null}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">
                  {formatDate(r.spentOn)}
                  {r.by ? ` · entered by ${r.by}` : ""}
                  {r.history.length > 1 ? <Tag tone="plain">Changed {r.history.length - 1} time{r.history.length === 2 ? "" : "s"}</Tag> : null}
                </p>
                {r.narration ? <p className="whitespace-pre-wrap text-sm wrap-anywhere">{r.narration}</p> : null}
                {r.file ? (
                  <a href={`/api/files/${r.file.id}`} target="_blank" rel="noopener" className={fileLink}>
                    <ExternalLink className="size-4 shrink-0" aria-hidden /> {r.file.name}
                  </a>
                ) : null}
                {r.history.length > 1 ? (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-muted-foreground">History</summary>
                    <ul className="mt-1 flex flex-col divide-y rounded-lg border">
                      {r.history.map((h) => (
                        <li key={h.id} className="p-2">
                          <p className="wrap-anywhere">{h.detail}</p>
                          {h.reason ? <p className="wrap-anywhere text-muted-foreground">Reason: {h.reason}</p> : null}
                          {h.file ? (
                            <a href={`/api/files/${h.file.id}`} target="_blank" rel="noopener" className={fileLink}>
                              <ExternalLink className="size-4 shrink-0" aria-hidden /> Old bill: {h.file.name}
                            </a>
                          ) : null}
                          <p className="text-xs text-muted-foreground">
                            {stamp(h.at)} · {h.by}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : (
        <EmptyState icon={Receipt} title={`No expense in ${data.period.label}`} description={data.can.manage ? "Add the first one with the button above." : "Entries appear here once Admin records them."} />
      )}
      {dialog ? <ExpenseDialog key={dialog.row?.id ?? "new"} data={data} row={dialog.row} onOpenChange={(o) => !o && setDialog(null)} /> : null}
    </div>
  );
}
