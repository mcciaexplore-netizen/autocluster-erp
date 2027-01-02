"use client";

import { ExternalLink, FileText, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/common/empty-state";
import { Field } from "@/components/forms/field";
import { FormDialog, Tag, fieldCls, stamp, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { addVendorBillAction, reviseVendorBillAction } from "@/lib/actions/admin-vendor-bills";
import { rupees } from "@/lib/admin/format";
import { monthLabel } from "@/lib/admin/rent-bill";
import { ADM_LIMIT } from "@/lib/admin/rules";
import type { VendorBillRowView, VendorBillsPageData } from "@/lib/admin/vendor-bill-views";
import { vendorListsService } from "@/lib/admin/vendor-bills";
import type { FileRef } from "@/lib/admin/views";
import { formatDate } from "@/lib/format";
import { AdminFileField } from "./file-field";
import { Section } from "./ui";

const fileLink = "inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-2 hover:underline wrap-anywhere";

function BillDialog({ data, row, onOpenChange, onSaved }: { data: VendorBillsPageData; row: VendorBillRowView | null; onOpenChange: (o: boolean) => void; onSaved: (warnings: string[]) => void }) {
  const { pending, run } = useAct();
  const [vendorId, setVendorId] = useState(row?.vendorId ?? "");
  const [serviceId, setServiceId] = useState(row?.serviceId ?? "");
  const [month, setMonth] = useState(row?.month ?? data.months[0]?.value ?? "");
  const [billNo, setBillNo] = useState(row?.billNo ?? "");
  const [billDate, setBillDate] = useState(row?.billDate ?? data.today);
  const [amount, setAmount] = useState(row ? String(row.amountPaise / 100) : "");
  const [narration, setNarration] = useState(row?.narration ?? "");
  const [file, setFile] = useState<FileRef | null>(row?.file ?? null);
  const [adviceNo, setAdviceNo] = useState(row?.adviceNo ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const services = data.services.filter((s) => s.isActive || s.id === row?.serviceId);
  const vendor = data.vendors.find((v) => v.id === vendorId);
  const service = data.services.find((s) => s.id === serviceId);
  const months = data.months.some((m) => m.value === month) ? data.months : [{ value: month, label: monthLabel(month) }, ...data.months];
  const notListed = vendor && service && !vendorListsService(vendor.services, service.name);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={row ? "Revise the bill" : "Add a bill"}
      description={row ? "It stays the same bill. The old values stay in History, with your reason." : "A register only: nothing is paid or approved here."}
      submitLabel={row ? "Save the revision" : "Add the bill"}
      pending={pending}
      onSubmit={() => {
        if (!vendorId) return setError("Please choose the vendor.");
        if (!serviceId) return setError("Please choose the service.");
        if (row && reason.trim().length < 5) return setError("Please write why you are revising it (at least a few words).");
        setError(null);
        const body = { vendorId, serviceId, month, billNo, billDate, amount, narration, fileId: file?.id ?? null, adviceNo };
        if (row) run(() => reviseVendorBillAction(row.id, body, reason), "Bill saved", (r) => (onSaved(r.warnings), onOpenChange(false)));
        else run(() => addVendorBillAction(body), "Bill added", (r) => (onSaved(r.warnings), onOpenChange(false)));
      }}
    >
      <Field label="Vendor" required helper="From Purchase's vendor list.">
        {(p) => (
          <select {...p} className={fieldCls} value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
            <option value="">Choose the vendor…</option>
            {data.vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
            {row && !data.vendors.some((v) => v.id === row.vendorId) ? <option value={row.vendorId}>{row.vendorName} (no longer active)</option> : null}
          </select>
        )}
      </Field>
      <Field label="Service" required>
        {(p) => (
          <select {...p} className={fieldCls} value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
            <option value="">Choose the service…</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.isActive ? "" : " (no longer in use)"}
              </option>
            ))}
          </select>
        )}
      </Field>
      {vendor && !vendor.approved ? <p className="text-sm font-medium text-amber-900">This vendor is not an approved vendor in Purchase yet. The bill can still be entered.</p> : null}
      {notListed ? <p className="text-sm font-medium text-amber-900">Purchase does not list this vendor for {service?.name}. The bill can still be entered.</p> : null}
      <Field label="Month the bill covers" required>
        {(p) => (
          <select {...p} className={fieldCls} value={month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Bill number" required>
        {(p) => <input {...p} value={billNo} onChange={(e) => setBillNo(e.target.value)} maxLength={60} className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Date of the bill" required helper="It cannot be in the future.">
        {(p) => <input {...p} type="date" value={billDate} max={data.today} onChange={(e) => setBillDate(e.target.value)} className={fieldCls} />}
      </Field>
      <Field label="Amount, in rupees" required>
        {(p) => <input {...p} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className={fieldCls} autoComplete="off" />}
      </Field>
      <Field label="Narration" optional>
        {(p) => <Textarea {...p} value={narration} onChange={(e) => setNarration(e.target.value)} maxLength={ADM_LIMIT.text} rows={3} />}
      </Field>
      <AdminFileField env={data.uploadEnv} file={file} setFile={setFile} id={`vendor-bill-file-${row?.id ?? "new"}`} label="The bill" hint="A PDF or a picture, up to 50 MB." />
      <Field label="Payment Desk number" optional helper="If the bill was sent to Payment Desk, type that request's number. Its status is then shown here; nothing is paid or changed from here.">
        {(p) => <input {...p} value={adviceNo} onChange={(e) => setAdviceNo(e.target.value)} maxLength={60} className={fieldCls} autoComplete="off" />}
      </Field>
      {row ? (
        <Field label="Why are you revising it?" required helper="Kept in History with the old values.">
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

function Totals({ data }: { data: VendorBillsPageData }) {
  const t = data.totals;
  if (!t.grandPaise) return <p className="text-sm text-muted-foreground">No bill covers {data.period.label}.</p>;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-lg">
        Total for {data.period.label}: <strong className="tabular-nums">{rupees(t.grandPaise)}</strong>
      </p>
      <ul className="flex flex-col gap-2">
        {t.byService.map((s) => (
          <li key={s.serviceId} className="rounded-xl border p-3">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium wrap-anywhere">{s.name}</span>
              <span className="font-semibold tabular-nums">{rupees(s.totalPaise)}</span>
            </p>
            <ul className="mt-1 flex flex-col gap-0.5 text-sm text-muted-foreground">
              {s.vendors.map((v) => (
                <li key={v.vendorId} className="flex flex-wrap justify-between gap-2">
                  <span className="wrap-anywhere">{v.name}</span>
                  <span className="tabular-nums">{rupees(v.totalPaise)}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The housekeeping and security bills register: a month's bills (or a year's totals) with the totals per service and vendor. */
export function VendorBillsView({ data }: { data: VendorBillsPageData }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ row: VendorBillRowView | null } | null>(null);
  const [said, setSaid] = useState<string[]>([]);
  const picked = data.period.kind === "year" ? `y:${data.period.value}` : `m:${data.period.value}`;
  const noServices = !data.services.some((s) => s.isActive);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border bg-card p-4">
        <Field label="Month covered" className="min-w-0 flex-1 sm:max-w-xs">
          {(p) => (
            <select
              {...p}
              className={fieldCls}
              value={picked}
              onChange={(e) => {
                const [kind, value] = e.target.value.split(":");
                router.push(kind === "y" ? `/admin/vendor-bills?year=${value}` : `/admin/vendor-bills?month=${value}`);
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
          <Button type="button" disabled={noServices} onClick={() => setDialog({ row: null })}>
            <Plus aria-hidden /> Add a bill
          </Button>
        ) : null}
        {noServices ? (
          <p className="basis-full text-sm text-muted-foreground">
            There is no service to enter a bill under yet. Whoever looks after Settings &gt; Admin adds the services there (for example Housekeeping and Security).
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
      {said.length ? (
        <section role="status" aria-live="polite" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
          <p className="font-medium">Saved. Please look at {said.length === 1 ? "this" : "these"}:</p>
          <ul className="list-disc pl-5 text-sm">
            {said.map((w) => (
              <li key={w} className="wrap-anywhere">
                {w}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <Section title={`Totals: ${data.period.label}`} hint={`${data.period.detail ? `${data.period.detail}. ` : ""}By service, and by vendor within each. Only what the bills say: nothing here is paid or approved.`}>
        <Totals data={data} />
      </Section>
      {data.period.kind === "year" ? (
        <Section title="Month by month" hint="Choose a month to see its bills.">
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.monthTotals.map((m) => (
              <li key={m.month} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <Link href={`/admin/vendor-bills?month=${m.month}`} className="font-medium text-primary underline-offset-2 hover:underline">
                  {m.label}
                </Link>
                <span className="tabular-nums">{m.totalPaise ? rupees(m.totalPaise) : "—"}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : data.rows.length ? (
        <Section title={`Bills: ${data.period.label}`}>
          <ul className="flex flex-col divide-y rounded-xl border">
            {data.rows.map((r) => (
              <li key={r.id} className="flex flex-col gap-1.5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 font-semibold wrap-anywhere">
                    {r.vendorName} <span className="font-normal text-muted-foreground">· {r.serviceName}</span>
                  </p>
                  <span className="flex items-center gap-2">
                    <span className="text-lg font-semibold tabular-nums">{rupees(r.amountPaise)}</span>
                    {data.can.manage ? (
                      <Button size="sm" variant="outline" onClick={() => setDialog({ row: r })}>
                        <Pencil aria-hidden /> Revise
                      </Button>
                    ) : null}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground wrap-anywhere">
                  Bill {r.billNo} dated {formatDate(r.billDate)}
                  {r.by ? ` · entered by ${r.by}` : ""}
                  {r.history.length > 1 ? <Tag tone="plain">Revised {r.history.length - 1} time{r.history.length === 2 ? "" : "s"}</Tag> : null}
                </p>
                {r.adviceNo ? (
                  <p className="text-sm wrap-anywhere">
                    <FileText className="mr-1 inline size-4" aria-hidden />
                    Payment Desk request {r.adviceNo}: <strong>{r.adviceState}</strong>
                  </p>
                ) : null}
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
                              <ExternalLink className="size-4 shrink-0" aria-hidden /> Old bill file: {h.file.name}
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
        <EmptyState icon={FileText} title={`No bill covers ${data.period.label}`} description={data.can.manage ? "Add the first one with the button above." : "Bills appear here once Admin enters them."} />
      )}
      {dialog ? <BillDialog key={dialog.row?.id ?? "new"} data={data} row={dialog.row} onOpenChange={(o) => !o && setDialog(null)} onSaved={setSaid} /> : null}
    </div>
  );
}
