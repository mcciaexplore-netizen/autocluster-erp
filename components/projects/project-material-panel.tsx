"use client";

import { ArrowDownToLine, ArrowUpFromLine, Info, PackageCheck, Plus, Printer, Trash2, Truck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addVendorReportsAction, cancelChallanAction, cancelInwardAction, createChallanInAction, createChallanOutAction, recordDeliveryAction, recordInwardAction, removeVendorReportAction, undoReturnsAction } from "@/lib/actions/project-material";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import { SHARED_WORDS, type SharedState } from "@/lib/projects/shared";
import type { ChallanRow, InwardItemRow, ProjectPage } from "@/lib/projects-data";
import { typedNumber } from "@/lib/quotes/strict-number";
import { AttachedFiles, FilesToAttach, type AttachedFile } from "@/components/common/attached-files";
import { FileDropzone } from "@/components/common/file-dropzone";
import { FormDialog, Tag, useAct } from "./ui";
import { VendorReportList } from "./vendor-report-list";

export interface ItemDraft {
  description: string;
  quantity: string;
  unit: string;
  returnable: boolean;
}
export const blankItem = (): ItemDraft => ({ description: "", quantity: "", unit: "", returnable: false });

/** Rows of items (what, how many, unit, and whether it comes back). Shared by the inward register and the challan out. */
export function ItemsEditor({ items, onChange, showReturnable }: { items: ItemDraft[]; onChange: (i: ItemDraft[]) => void; showReturnable?: boolean }) {
  const set = (i: number, patch: Partial<ItemDraft>) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="flex flex-col gap-2">
      {items.map((it, i) => (
        <div key={i} className="grid gap-2 rounded-xl border p-3 sm:grid-cols-[1fr_6rem_6rem_auto]">
          <Input aria-label={`Item ${i + 1}: what it is`} placeholder="What it is" value={it.description} maxLength={300} onChange={(e) => set(i, { description: e.target.value })} className="h-11" />
          <Input aria-label={`Item ${i + 1}: quantity`} placeholder="Quantity" inputMode="decimal" value={it.quantity} onChange={(e) => set(i, { quantity: e.target.value })} className="h-11" />
          <Input aria-label={`Item ${i + 1}: unit`} placeholder="Unit (nos, kg)" value={it.unit} maxLength={20} onChange={(e) => set(i, { unit: e.target.value })} className="h-11" />
          <Button type="button" variant="ghost" size="icon" className="size-11" aria-label={`Remove item ${i + 1}`} disabled={items.length === 1} onClick={() => onChange(items.filter((_, j) => j !== i))}>
            <Trash2 className="size-4" aria-hidden />
          </Button>
          {showReturnable ? (
            <label className="flex items-center gap-2 text-sm sm:col-span-4">
              <input type="checkbox" checked={it.returnable} onChange={(e) => set(i, { returnable: e.target.checked })} className="size-4" />
              Returnable (it goes back to the customer)
            </label>
          ) : null}
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => onChange([...items, blankItem()])}>
        <Plus className="size-4" aria-hidden /> Add another item
      </Button>
    </div>
  );
}

/** A quantity that is not plain digits ("0x10", "9,5") goes on as NaN, and the server answers "Item 1: Please enter the quantity as a number." */
export const toLines = (items: ItemDraft[]) => items.map((i) => ({ description: i.description, quantity: typedNumber(i.quantity, 3), unit: i.unit, returnable: i.returnable }));

const NoticeBox = ({ children }: { children: React.ReactNode }) => (
  <p role="status" className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
    <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
    <span>{children}</span>
  </p>
);

/** Whether a line comes back to the customer, and how much of it has. */
export function ReturnTag({ item }: { item: InwardItemRow }) {
  if (!item.returnable) return <span className="text-muted-foreground">(not returned)</span>;
  if (!item.returned) return <Tag tone="info">Returnable</Tag>;
  const all = item.returned.quantity >= Number(item.quantity);
  return (
    <>
      <Tag tone={all ? "ok" : "hold"}>{all ? "Returned" : `${item.returned.quantity} returned`}</Tag>{" "}
      <span className="text-muted-foreground">{item.returned.deliveries.map((d) => `${formatDate(d.on)}, delivery challan ${d.number}`).join("; ")}</span>
    </>
  );
}

/** Material in (the inward register), challans for an outsourced job, and material out (delivery) of one project. */
export function ProjectMaterialPanel({ data }: { data: ProjectPage }) {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <InwardPanel data={data} />
      <DeliveryPanel data={data} />
      {data.project.isOutsourced ? (
        <div className="lg:col-span-2">
          <ChallanPanel data={data} />
        </div>
      ) : null}
    </div>
  );
}

function InwardPanel({ data }: { data: ProjectPage }) {
  const { pending, run } = useAct();
  const [dialog, askReason] = useAskReason();
  const [open, setOpen] = useState(false);
  const [receivedOn, setReceivedOn] = useState(data.today);
  const [receivedBy, setReceivedBy] = useState("");
  const [note, setNote] = useState("");
  const [items, setItems] = useState<ItemDraft[]>([blankItem()]);
  const [files, setFiles] = useState<AttachedFile[]>([]);
  const p = data.project;
  const canRecord = data.can.material && p.status !== "CANCELLED";
  const cancel = async (id: string, number: string) => {
    const reason = await askReason({ title: `Cancel inward entry ${number}`, description: "The number stays used and is never given again.", confirmLabel: "Cancel entry" });
    if (reason) run(() => cancelInwardAction(id, reason), "The entry was cancelled.");
  };
  return (
    <Panel
      title="Material in (inward register)"
      icon={ArrowDownToLine}
      action={
        canRecord ? (
          <Button type="button" size="sm" onClick={() => setOpen(true)}>
            <Plus className="size-4" aria-hidden /> Record material in
          </Button>
        ) : null
      }
    >
      {dialog}
      {data.notices.inward ? <NoticeBox>{data.notices.inward}</NoticeBox> : null}
      {!data.inward.length ? (
        <p className="mt-2 text-sm text-muted-foreground">No material has been recorded for this project yet.</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-3">
          {data.inward.map((e) => (
            <li key={e.id} className="rounded-xl border p-3 text-sm wrap-anywhere">
              <p className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-primary">
                  {e.number} {e.cancelled ? <Tag tone="cancelled">Cancelled</Tag> : null}
                </span>
                <span className="text-muted-foreground">
                  {formatDate(e.receivedOn)} · received by {e.receivedByName}
                </span>
              </p>
              <ul className="mt-1 list-disc pl-5">
                {e.items.map((i, k) => (
                  <li key={k}>
                    {i.description} - {Number(i.quantity)} {i.unit ?? ""} <ReturnTag item={i} />
                  </li>
                ))}
              </ul>
              {e.note ? <p className="mt-1 text-muted-foreground">{e.note}</p> : null}
              <AttachedFiles files={e.files} />
              <div className="mt-1 flex gap-1">
                <HistoryButton kind="inward_entry" id={e.id} name={`Inward ${e.number}`} />
                {canRecord && !e.cancelled ? (
                  <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => cancel(e.id, e.number)}>
                    Cancel entry
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        wide
        title="Record material in"
        description="What the customer sent. The inward number is given when you save."
        pending={pending}
        submitLabel={data.notices.inward ? "Not set up yet" : "Save and give an inward number"}
        onSubmit={() => {
          if (data.notices.inward) return;
          run(
            () => recordInwardAction({ projectId: p.id, receivedOn, receivedBy: receivedBy || null, note, items: toLines(items), fileIds: files.map((f) => f.id) }),
            "Material recorded.",
            () => {
              setOpen(false);
              setItems([blankItem()]);
              setFiles([]);
              setNote("");
            },
          );
        }}
      >
        {data.notices.inward ? <NoticeBox>{data.notices.inward}</NoticeBox> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Labelled label="Date received">
            <Input type="date" value={receivedOn} max={data.today} onChange={(e) => setReceivedOn(e.target.value)} className="h-11" required />
          </Labelled>
          <Labelled label="Received by" hint="Leave as it is if it was you.">
            <select className={selectCls} value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)}>
              <option value="">Me</option>
              {data.people.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Labelled>
        </div>
        <ItemsEditor items={items} onChange={setItems} showReturnable />
        <FilesToAttach label="Photos or papers that came with it (optional)" env={data.uploadEnv} files={files} onChange={setFiles} />
        <Labelled label="A note (optional)">
          <textarea className={textareaCls} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </Labelled>
      </FormDialog>
    </Panel>
  );
}

function DeliveryPanel({ data }: { data: ProjectPage }) {
  const { pending, run } = useAct();
  const [dialog, askReason] = useAskReason();
  const undo = async (id: string, number: string) => {
    const reason = await askReason({ title: `Material of ${number} was not returned`, description: "The customer's material counts as still here again. The delivery challan stays.", confirmLabel: "Mark as not returned" });
    if (reason) run(() => undoReturnsAction(id, reason), "Marked as not returned.");
  };
  const [open, setOpen] = useState(false);
  const [deliveredOn, setDeliveredOn] = useState(data.today);
  const [sentBy, setSentBy] = useState("");
  const [itemsNote, setItemsNote] = useState("");
  const [note, setNote] = useState("");
  // The customer's returnable material still here: ticked, with all of it, until someone says otherwise.
  const here = data.inward.filter((e) => !e.cancelled).flatMap((e) => e.items.flatMap((i) => {
    const left = Math.round((Number(i.quantity) - (i.returned?.quantity ?? 0)) * 1000) / 1000;
    return i.id && i.returnable && left > 0 ? [{ id: i.id, number: e.number, description: i.description, unit: i.unit, left }] : [];
  }));
  const [back, setBack] = useState<Record<string, { on: boolean; quantity: string }>>({});
  // Everything that can go with it is ticked until someone says otherwise.
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const backOf = (i: { id: string; left: number }) => back[i.id] ?? { on: true, quantity: String(i.left) };
  const p = data.project;
  const canRecord = data.can.material && p.status !== "CANCELLED";
  const shown = (v: SharedState) => `${SHARED_WORDS[v.kind]}${v.at ? ` on ${formatDate(todayInIndia(new Date(v.at)))}` : ""}`;
  return (
    <Panel
      title="Material out (delivery)"
      icon={PackageCheck}
      action={
        canRecord ? (
          <Button type="button" size="sm" onClick={() => setOpen(true)}>
            <Plus className="size-4" aria-hidden /> Record delivery
          </Button>
        ) : null
      }
    >
      {dialog}
      {data.notices.delivery ? <NoticeBox>{data.notices.delivery}</NoticeBox> : null}
      <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Test report sent to the customer</dt>
          <dd className="font-medium">{shown(data.shared.report)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Invoice sent to the customer</dt>
          <dd className="font-medium">{shown(data.shared.invoice)}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">Customer feedback link</dt>
          <dd className="font-medium">
            {data.feedbackLink ? (
              <a href={data.feedbackLink} target="_blank" rel="noreferrer" className="break-all text-primary underline underline-offset-4">
                {data.feedbackLink}
              </a>
            ) : (
              "Not set yet (Settings > Projects)"
            )}
          </dd>
        </div>
      </dl>
      {p.isOutsourced ? (
        <div className="mt-3">
          <p className="mb-1 text-sm text-muted-foreground">Vendor&apos;s report, to send with the invoice and the feedback link</p>
          {data.vendorReports.length ? <VendorReportList files={data.vendorReports} /> : <p className="text-sm font-medium">None yet. It is added below, or with the challan in or the GRN.</p>}
        </div>
      ) : null}
      <p className="mt-1 text-xs text-muted-foreground">“Sent” follows the outbox of Lab work and Invoicing: it shows once the email has gone, or after “I sent it”.</p>
      {!data.deliveries.length ? (
        <p className="mt-3 text-sm text-muted-foreground">Nothing has been delivered yet.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {data.deliveries.map((d) => (
            <li key={d.id} className="rounded-xl border p-3 text-sm wrap-anywhere">
              <p className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-primary">Delivery challan {d.number}</span>
                <span className="text-muted-foreground">
                  {formatDate(d.deliveredOn)} · sent by {d.sentByName}
                </span>
              </p>
              {d.itemsNote ? <p>{d.itemsNote}</p> : null}
              {d.note ? <p className="text-muted-foreground">{d.note}</p> : null}
              {d.sentWith.length ? <p className="text-muted-foreground">Sent with it: {d.sentWith.map((x) => `${x.kind === "INVOICE" ? "invoice" : "test report"} ${x.number}`).join(", ")}</p> : null}
              <Button asChild variant="outline" size="sm" className="mt-1 mr-1">
                <a href={`/projects/deliveries/${d.id}/pdf`} target="_blank" rel="noreferrer">
                  <Printer className="size-4" aria-hidden /> Print the delivery challan
                </a>
              </Button>
              <HistoryButton kind="project_delivery" id={d.id} name={`Delivery ${d.number}`} />
              {canRecord && d.returned ? (
                <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => undo(d.id, d.number)}>
                  Material was not returned
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title="Record delivery"
        description="The delivery challan number is given when you save."
        pending={pending}
        submitLabel={data.notices.delivery ? "Not set up yet" : "Save and give a challan number"}
        onSubmit={() => {
          if (data.notices.delivery) return;
          run(() => recordDeliveryAction({ projectId: p.id, deliveredOn, sentBy: sentBy || null, itemsNote, note, sentWithIds: data.canSend.filter((x) => !leftOut.includes(x.id)).map((x) => x.id), returns: here.filter((i) => backOf(i).on).map((i) => ({ itemId: i.id, quantity: typedNumber(backOf(i).quantity, 3) })) }), "Delivery recorded.", () => {
            setOpen(false);
            setLeftOut([]);
            setBack({});
            setItemsNote("");
            setNote("");
          });
        }}
      >
        {data.notices.delivery ? <NoticeBox>{data.notices.delivery}</NoticeBox> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Labelled label="Delivery date">
            <Input type="date" value={deliveredOn} max={data.today} onChange={(e) => setDeliveredOn(e.target.value)} className="h-11" required />
          </Labelled>
          <Labelled label="Sent by" hint="Leave as it is if it was you.">
            <select className={selectCls} value={sentBy} onChange={(e) => setSentBy(e.target.value)}>
              <option value="">Me</option>
              {data.people.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Labelled>
        </div>
        {p.isOutsourced && data.vendorReports.length ? (
          <div className="flex flex-col gap-1 text-sm">
            <p className="font-medium">Send with it: the vendor&apos;s report</p>
            <VendorReportList files={data.vendorReports} />
            <p className="text-muted-foreground">Open it first: check that you want the customer to see the vendor&apos;s name. The invoice and the feedback link are on this page too.</p>
          </div>
        ) : null}
        {data.canSend.length ? (
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium">Goes with it (printed on the delivery challan)</legend>
            {data.canSend.map((x) => (
              <label key={x.id} className="flex min-h-11 items-center gap-3 text-sm wrap-anywhere">
                <input type="checkbox" className="size-4 shrink-0 accent-[var(--primary)]" checked={!leftOut.includes(x.id)} onChange={(e) => setLeftOut(e.target.checked ? leftOut.filter((id) => id !== x.id) : [...leftOut, x.id])} />
                {x.kind === "INVOICE" ? "Invoice" : "Test report"} {x.number}
              </label>
            ))}
          </fieldset>
        ) : null}
        {here.length ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">The customer&apos;s material going back</legend>
            {here.map((i) => (
              <div key={i.id} className="grid items-center gap-2 rounded-xl border p-3 sm:grid-cols-[1fr_8rem]">
                <label className="flex min-h-11 min-w-0 items-center gap-3 text-sm wrap-anywhere">
                  <input type="checkbox" className="size-4 shrink-0 accent-[var(--primary)]" checked={backOf(i).on} onChange={(e) => setBack({ ...back, [i.id]: { ...backOf(i), on: e.target.checked } })} />
                  <span className="min-w-0">
                    {i.description} <span className="text-muted-foreground">({i.number}, {i.left} {i.unit ?? ""} still here)</span>
                  </span>
                </label>
                {backOf(i).on ? <Input aria-label={`Quantity going back: ${i.description}`} inputMode="decimal" value={backOf(i).quantity} onChange={(e) => setBack({ ...back, [i.id]: { on: true, quantity: e.target.value } })} className="h-11" /> : <span className="text-sm text-muted-foreground">Stays here</span>}
              </div>
            ))}
          </fieldset>
        ) : null}
        <Labelled label={here.some((i) => backOf(i).on) ? "What else was sent (optional)" : "What was sent"}>
          <textarea className={textareaCls} value={itemsNote} maxLength={1000} onChange={(e) => setItemsNote(e.target.value)} required={!here.some((i) => backOf(i).on)} />
        </Labelled>
        <Labelled label="A note (optional)">
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} className="h-11" />
        </Labelled>
      </FormDialog>
    </Panel>
  );
}

function ChallanPanel({ data }: { data: ProjectPage }) {
  const { pending, run } = useAct();
  const [dialog, askReason] = useAskReason();
  const [outOpen, setOutOpen] = useState(false);
  const [inFor, setInFor] = useState<ChallanRow | null>(null);
  const [vendorId, setVendorId] = useState("");
  // The purchase order the items go out under; "NONE" = there is none, with the reason. One order: already chosen.
  const [orderId, setOrderId] = useState(data.orders.length === 1 ? data.orders[0].id : data.orders.length ? "" : "NONE");
  const [noOrderReason, setNoOrderReason] = useState("");
  const order = data.orders.find((o) => o.id === orderId);
  const [challanDate, setChallanDate] = useState(data.today);
  const [purpose, setPurpose] = useState("");
  const [expected, setExpected] = useState("");
  const [note, setNote] = useState("");
  const [items, setItems] = useState<ItemDraft[]>([blankItem()]);
  const [back, setBack] = useState<Record<string, string>>({});
  const [inDate, setInDate] = useState(data.today);
  const p = data.project;
  const canRecord = data.can.material && p.status !== "CANCELLED";
  const notice = data.notices.challanOut;
  const inNotice = data.notices.challanIn;
  // The vendor's report that came with the items of this challan in.
  const [reports, setReports] = useState<{ id: string; name: string }[]>([]);
  const removeReport = async (f: { id: string; name: string }) => {
    const reason = await askReason({ title: `Remove ${f.name}?`, description: "It is no longer offered when the material goes out. History keeps its name.", confirmLabel: "Remove the file" });
    if (reason) run(() => removeVendorReportAction(f.id, reason), "The file is removed.");
  };
  const cancel = async (c: ChallanRow) => {
    const reason = await askReason({ title: `Cancel challan ${c.number}`, description: "The number stays used and is never given again.", confirmLabel: "Cancel challan" });
    if (reason) run(() => cancelChallanAction(c.id, reason), "The challan was cancelled.");
  };
  return (
    <Panel
      title="Challans (outsourced job)"
      icon={Truck}
      action={
        canRecord ? (
          <Button type="button" size="sm" onClick={() => setOutOpen(true)}>
            <ArrowUpFromLine className="size-4" aria-hidden /> New challan out
          </Button>
        ) : null
      }
    >
      {dialog}
      {notice ? <NoticeBox>{notice}</NoticeBox> : null}
      {inNotice && inNotice !== notice ? <NoticeBox>{inNotice}</NoticeBox> : null}
      <p className="mt-2 text-sm text-muted-foreground">
        A challan out made under a purchase order closes when everything is back and Purchase has accepted the goods receipt (GRN). The vendor list is in Settings &gt; Projects.
      </p>
      <div className="mt-3 flex flex-col gap-2">
        <p className="text-sm font-medium">Vendor&apos;s report</p>
        {data.vendorReports.length ? <VendorReportList files={data.vendorReports} pending={pending} onRemove={canRecord ? removeReport : undefined} /> : <p className="text-sm text-muted-foreground">No report has been added yet.</p>}
        {canRecord ? <FileDropzone env={data.uploadEnv} disabled={pending} onUploaded={(f) => f.length && run(() => addVendorReportsAction(p.id, f.map((x) => x.id)), "The vendor's report is added.")} /> : null}
      </div>
      {!data.challans.length ? (
        <p className="mt-3 text-sm text-muted-foreground">No challans yet.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-3">
          {data.challans.map((c) => (
            <li key={c.id} className="rounded-xl border p-3 text-sm wrap-anywhere">
              <p className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-primary">
                  Challan {c.direction === "OUT" ? "out" : "in"} {c.number}{" "}
                  <Tag tone={c.state.tone}>{c.state.label}</Tag>{" "}
                  {c.late ? <Tag tone="late">{c.late} {c.late === 1 ? "day" : "days"} late</Tag> : null}
                </span>
                <span className="text-muted-foreground">
                  {formatDate(c.challanDate)} · {c.vendorName}
                  {c.expectedReturnOn ? ` · back by ${formatDate(c.expectedReturnOn)}` : ""}
                </span>
              </p>
              {c.purpose ? <p>Purpose: {c.purpose}</p> : null}
              {c.poNo ? <p>Purchase order {c.poNo}{c.pcsNo ? `, PCS ${c.pcsNo}` : ""}{c.grnNo ? `, GRN ${c.grnNo}` : ""}</p> : null}
              {c.noOrderReason ? <p className="text-muted-foreground">No purchase order: {c.noOrderReason}</p> : null}
              {c.outNumber ? <p className="text-muted-foreground">Against challan out {c.outNumber}</p> : null}
              <ul className="mt-1 list-disc pl-5">
                {c.items.map((i) => (
                  <li key={i.id}>
                    {i.description} - {Number(i.quantity)} {i.unit ?? ""}
                    {c.direction === "OUT" ? <span className="text-muted-foreground"> (back: {i.returned})</span> : null}
                  </li>
                ))}
              </ul>
              {c.cancelReason ? <p className="text-muted-foreground">Cancelled: {c.cancelReason}</p> : null}
              <div className="mt-1 flex flex-wrap gap-1">
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/projects/challans/${c.id}`}>
                    <Printer className="size-4" aria-hidden /> Print or PDF
                  </Link>
                </Button>
                <HistoryButton kind="project_challan" id={c.id} name={`Challan ${c.number}`} />
                {canRecord && c.direction === "OUT" && (c.status === "OPEN" || c.status === "PARTLY_RETURNED") ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setBack({});
                      setInDate(data.today);
                      setNote("");
                      setReports([]);
                      setInFor(c);
                    }}
                  >
                    <ArrowDownToLine className="size-4" aria-hidden /> Record challan in
                  </Button>
                ) : null}
                {canRecord && c.status !== "CANCELLED" ? (
                  <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => cancel(c)}>
                    Cancel challan
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <FormDialog
        open={outOpen}
        onOpenChange={setOutOpen}
        wide
        title="New challan out"
        description="Items sent to the vendor, and when they should be back. The number is given when you save."
        pending={pending}
        submitLabel={notice ? "Not set up yet" : "Save and give a challan number"}
        onSubmit={() => {
          if (notice) return;
          run(
            () => createChallanOutAction({ projectId: p.id, orderId: order?.id ?? null, vendorId: order ? null : vendorId || null, noOrderReason: order ? "" : noOrderReason, challanDate, purpose, expectedReturnOn: expected || null, note, items: toLines(items).map((i) => ({ description: i.description, quantity: i.quantity, unit: i.unit })) }),
            "Challan saved.",
            () => {
              setOutOpen(false);
              setItems([blankItem()]);
              setPurpose("");
              setNoOrderReason("");
              setNote("");
            },
          );
        }}
      >
        {notice ? <NoticeBox>{notice}</NoticeBox> : null}
        {!order && !data.vendors.length ? <NoticeBox>There are no vendors yet. An admin adds them in Settings &gt; Projects.</NoticeBox> : null}
        <Labelled label="Vendor's purchase order" hint={order ? `Sent to ${order.vendorName}${order.pcsNo ? `, PCS ${order.pcsNo}` : ""}.` : data.orders.length ? undefined : "No approved purchase order has been made for this job yet."}>
          <select className={selectCls} value={orderId} onChange={(e) => setOrderId(e.target.value)} required>
            <option value="">Choose the purchase order</option>
            {data.orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.poNo} - {o.vendorName}
              </option>
            ))}
            <option value="NONE">No purchase order</option>
          </select>
        </Labelled>
        {orderId === "NONE" ? (
          <Labelled label="Why is there no purchase order?">
            <Input value={noOrderReason} maxLength={500} onChange={(e) => setNoOrderReason(e.target.value)} className="h-11" required />
          </Labelled>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-3">
          <Labelled label="Vendor">
            {order ? <p className="flex min-h-11 items-center text-sm wrap-anywhere">{order.vendorName}</p> : <select className={selectCls} value={vendorId} onChange={(e) => setVendorId(e.target.value)} required>
              <option value="">Choose the vendor</option>
              {data.vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>}
          </Labelled>
          <Labelled label="Challan date">
            <Input type="date" value={challanDate} max={data.today} onChange={(e) => setChallanDate(e.target.value)} className="h-11" required />
          </Labelled>
          <Labelled label="Expected back by">
            <Input type="date" value={expected} min={challanDate} onChange={(e) => setExpected(e.target.value)} className="h-11" />
          </Labelled>
        </div>
        <Labelled label="Purpose (why they are sent)">
          <Input value={purpose} maxLength={300} onChange={(e) => setPurpose(e.target.value)} className="h-11" required />
        </Labelled>
        <ItemsEditor items={items} onChange={setItems} />
        <Labelled label="A note (optional)">
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} className="h-11" />
        </Labelled>
      </FormDialog>
      <FormDialog
        open={!!inFor}
        onOpenChange={(o) => !o && setInFor(null)}
        wide
        title={`Record challan in (against ${inFor?.number ?? ""})`}
        description="Enter how much of each item came back. Leave a line empty if nothing came back."
        pending={pending}
        submitLabel={inNotice ? "Not set up yet" : "Save and give a challan number"}
        onSubmit={() => {
          if (!inFor || inNotice) return;
          run(
            () => createChallanInAction({ outChallanId: inFor.id, challanDate: inDate, note, items: inFor.items.map((i) => ({ outItemId: i.id, quantity: (back[i.id] ?? "").trim() ? typedNumber(back[i.id], 3) : 0 })), reportFileIds: reports.map((f) => f.id) }),
            "Challan in saved.",
            () => setInFor(null),
          );
        }}
      >
        {inNotice ? <NoticeBox>{inNotice}</NoticeBox> : null}
        <Labelled label="Date the items came back">
          <Input type="date" value={inDate} max={data.today} onChange={(e) => setInDate(e.target.value)} className="h-11 sm:w-48" required />
        </Labelled>
        <div className="flex flex-col gap-2">
          {inFor?.items.map((i) => (
            <div key={i.id} className="grid items-center gap-2 rounded-xl border p-3 sm:grid-cols-[1fr_9rem]">
              <p className="text-sm">
                {i.description} - sent {Number(i.quantity)} {i.unit ?? ""}, back so far {i.returned}
              </p>
              <Input aria-label={`Quantity back: ${i.description}`} inputMode="decimal" placeholder="Back now" value={back[i.id] ?? ""} onChange={(e) => setBack({ ...back, [i.id]: e.target.value })} className="h-11" />
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-2 text-sm">
          <p className="font-medium">The vendor&apos;s report (optional)</p>
          {reports.length ? <p className="wrap-anywhere">{reports.map((f) => f.name).join(", ")}</p> : null}
          <FileDropzone env={data.uploadEnv} disabled={pending} onUploaded={(f) => setReports((x) => [...x, ...f.map((y) => ({ id: y.id, name: y.name }))])} />
        </div>
        <Labelled label="A note (optional)">
          <Input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} className="h-11" />
        </Labelled>
      </FormDialog>
    </Panel>
  );
}
