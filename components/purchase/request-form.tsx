"use client";

import { FileText, Plus, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { FileDropzone } from "@/components/common/file-dropzone";
import { HistoryButton } from "@/components/common/history-button";
import { PageHeader } from "@/components/common/page-header";
import { useAskReason } from "@/components/common/reason-dialog";
import { ItemPicker } from "@/components/inventory/pickers";
import { fieldCls, stamp, useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { askRequestAction, saveRequestAction } from "@/lib/actions/purchase-requests";
import type { ActionResult } from "@/lib/actions/run-action";
import type { BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { rupeesToPaise } from "@/lib/quotes/lines";
import { LIMIT } from "@/lib/purchase/limits";
import { bandFor, bandRange, type RequestInput, type RequestLineInput, URGENCY_LABEL, URGENCIES } from "@/lib/purchase/requests";
import type { RequestPageView } from "@/lib/purchase/views";
import { RequestStateTag, UrgencyTag } from "./chrome";

const blankLine = (): RequestLineInput => ({ itemId: null, description: "", quantity: "", unit: "" });

const NOTE = "rounded-xl border px-4 py-3 text-base";

export function RequestForm({ data, uploadEnv }: { data: RequestPageView; uploadEnv: BlobEnv }) {
  const router = useRouter();
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [v, setV] = useState<RequestInput>(data.values);
  const [files, setFiles] = useState<{ id: string; name: string }[]>(data.files);
  const isNew = data.id === "new";
  const editable = data.can.edit;
  const blocked = isNew && !!data.numberNotice;
  const set = (k: keyof RequestInput, val: string) => setV((x) => ({ ...x, [k]: val }));
  const setLine = (i: number, patch: Partial<RequestLineInput>) => setV((x) => ({ ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const input = (): RequestInput => ({ ...v, fileIds: files.map((f) => f.id) });
  const nameOfVendor = (id: string) => data.vendors.find((x) => x.id === id)?.name ?? "A vendor";
  const addVendor = (id: string) => {
    if (!id || v.vendorIds.includes(id)) return;
    if (v.vendorIds.length >= LIMIT.preferredVendors) {
      toast.error(`A request can name up to ${LIMIT.preferredVendors} preferred vendors.`);
      return;
    }
    setV((x) => ({ ...x, vendorIds: [...x.vendorIds, id] }));
  };
  const paise = rupeesToPaise(v.estimated) ?? 0;
  const band = bandFor(data.bands, paise);

  function addLine() {
    if (v.lines.length >= LIMIT.lines) {
      toast.error(`A request can have up to ${LIMIT.lines} lines.`);
      return;
    }
    setV((x) => ({ ...x, lines: [...x.lines, blankLine()] }));
  }

  function save() {
    run(
      () => saveRequestAction(isNew ? null : data.id, input()),
      "Saved.",
      (r) => {
        if (isNew) router.replace(`/purchase/requests/${r.id}`);
      },
    );
  }

  // A request someone else wrote (an urgent one Admin may send) has nothing to save: it is only sent.
  async function askOnly() {
    const reason = await askReason({
      title: "Send this request for approval?",
      description: "Say why this is needed. The approvers see it.",
      confirmLabel: "Send for approval",
    });
    if (!reason) return;
    run(() => askRequestAction(data.id, reason), "Sent for approval.", () => router.refresh());
  }

  async function saveAndAsk() {
    const reason = await askReason({
      title: "Send this request for approval?",
      description: "Say why this is needed. The approvers see it. Your changes on this page are saved first.",
      confirmLabel: "Send for approval",
    });
    if (!reason) return;
    run(async (): Promise<ActionResult<{ id: string }>> => {
      const saved = await saveRequestAction(isNew ? null : data.id, input());
      if (!saved.ok) return saved;
      const asked = await askRequestAction(saved.data.id, reason);
      if (!asked.ok) {
        // Saved, but not sent: go to the saved request, so a second try does not make a second request.
        if (isNew) router.replace(`/purchase/requests/${saved.data.id}`);
        return asked;
      }
      if (isNew) router.replace(`/purchase/requests/${saved.data.id}`);
      return { ok: true, data: { id: saved.data.id } };
    }, "Sent for approval.");
  }

  return (
    <>
      {reasonDialog}
      <PageHeader
        title={isNew ? "New purchase request" : (data.requestNo ?? "Purchase request")}
        description={
          isNew ? (
            "Write what is needed and save. Send it for approval when it is complete."
          ) : (
            <span className="inline-flex flex-wrap items-center gap-2">
              <RequestStateTag status={data.status} />
              <UrgencyTag urgency={v.urgency} />
              {data.requestedByName ? <span className="text-muted-foreground">Asked by {data.requestedByName}</span> : null}
              {data.createdAt ? <span className="text-muted-foreground">on {formatDate(data.createdAt)}</span> : null}
            </span>
          )
        }
        actions={!isNew ? <HistoryButton kind="pur_request" id={data.id} name={data.requestNo ?? undefined} /> : null}
      />

      {blocked ? (
        <p className={`${NOTE} mb-4 border-amber-300 bg-amber-50 text-amber-950`} role="status">
          {data.numberNotice}
        </p>
      ) : null}
      {data.waiting ? (
        <p className={`${NOTE} mb-4 border-amber-300 bg-amber-50 text-amber-950`} role="status">
          Waiting for approval. {data.waiting.line}. It cannot be changed while it waits. To change it, withdraw it first (My approvals).
        </p>
      ) : null}
      {data.status === "REJECTED" ? (
        <p className={`${NOTE} mb-4 border-red-300 bg-red-50 text-red-950`}>
          This request was not approved{data.answer ? ` by ${data.answer.by} on ${stamp(data.answer.at)}` : ""}.
          {data.answer?.reason ? ` Reason: ${data.answer.reason}.` : ""} Change it and send it again.
        </p>
      ) : null}
      {data.status === "APPROVED" ? (
        <p className={`${NOTE} mb-4 border-emerald-300 bg-emerald-50 text-emerald-950`}>
          Approved{data.decidedAt ? ` on ${formatDate(data.decidedAt)}` : ""}. Purchase can now ask vendors for quotations.
          {data.answer?.reason ? ` Note: ${data.answer.reason}.` : ""}
        </p>
      ) : null}
      {data.status === "CONVERTED" ? <p className={`${NOTE} mb-4 bg-secondary/50`}>An order was made from this request, so it is closed for changes.</p> : null}
      {data.can.askNote ? <p className={`${NOTE} mb-4 bg-secondary/50`}>{data.can.askNote}</p> : null}
      {data.urgentOnly && editable ? <p className={`${NOTE} mb-4 bg-secondary/50`}>As Admin you write urgent purchase requests. The head of the department writes the others.</p> : null}

      <div className="flex flex-col gap-5">
        <Panel title="The request">
          <div className="grid gap-4 sm:grid-cols-2">
            <Labelled label="Department">
              <select className={selectCls} value={v.deptCode} disabled={!editable || (!isNew && data.status !== "DRAFT" && data.status !== "REJECTED")} onChange={(e) => set("deptCode", e.target.value)}>
                <option value="">Choose the department</option>
                {data.departments.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.name}
                  </option>
                ))}
              </select>
            </Labelled>
            <Labelled label="How urgent">
              <select className={selectCls} value={v.urgency} disabled={!editable || data.urgentOnly} onChange={(e) => set("urgency", e.target.value)}>
                {URGENCIES.filter((u) => !(data.urgentOnly && editable) || u === "URGENT").map((u) => (
                  <option key={u} value={u}>
                    {URGENCY_LABEL[u]}
                  </option>
                ))}
              </select>
            </Labelled>
            <Labelled label="What is needed" hint="In a few words, like a title." className="sm:col-span-2">
              <input className={fieldCls} value={v.title} maxLength={LIMIT.short} disabled={!editable} onChange={(e) => set("title", e.target.value)} />
            </Labelled>
            <Labelled label="Needed by">
              <input className={fieldCls} type="date" value={v.requiredBy} disabled={!editable} onChange={(e) => set("requiredBy", e.target.value)} />
            </Labelled>
            <Labelled label="Estimated amount (Rs)" hint="Your best guess for the whole request.">
              <input className={fieldCls} inputMode="decimal" value={v.estimated} maxLength={20} disabled={!editable} onChange={(e) => set("estimated", e.target.value)} />
            </Labelled>
            <Labelled label="Why it is needed" className="sm:col-span-2">
              <textarea className={textareaCls} rows={3} maxLength={1000} value={v.reason} disabled={!editable} onChange={(e) => set("reason", e.target.value)} />
            </Labelled>
            <Labelled label="Project or enquiry (for outsourced work)" hint="Type the project reference or the enquiry number. Leave empty if there is none." className="sm:col-span-2">
              <input className={fieldCls} value={v.link} maxLength={60} disabled={!editable} onChange={(e) => set("link", e.target.value)} />
            </Labelled>
            {data.linked && !editable ? (
              <p className="text-sm sm:col-span-2">
                Linked to{" "}
                {data.linked.href ? (<Link href={data.linked.href} className="font-medium text-primary underline-offset-2 hover:underline">{data.linked.label}</Link>) : data.linked.label}
                .
              </p>
            ) : null}
          </div>
        </Panel>

        <Panel title="Items">
          <ul className="flex flex-col gap-4">
            {v.lines.map((l, i) => (
              <li key={i} className="rounded-xl border p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-muted-foreground">Line {i + 1}</span>
                  {editable && v.lines.length > 1 ? (
                    <Button type="button" variant="ghost" size="sm" aria-label={`Remove line ${i + 1}`} onClick={() => setV((x) => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }))}>
                      <Trash2 aria-hidden /> Remove
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-3 md:grid-cols-12">
                  {editable ? (
                    <div className="md:col-span-12">
                      <ItemPicker
                        items={data.items}
                        value={l.itemId ?? ""}
                        label={`Item for line ${i + 1}`}
                        onChange={(id) => {
                          const it = data.items.find((x) => x.id === id);
                          if (it) setLine(i, { itemId: it.id, description: it.name, unit: it.unit });
                        }}
                      />
                      <p className="mt-1 text-sm text-muted-foreground">Choose an item from the list, or leave this and type what is needed below.</p>
                    </div>
                  ) : null}
                  <Labelled label="Description" className="md:col-span-6">
                    <input className={fieldCls} value={l.description} maxLength={300} disabled={!editable} onChange={(e) => setLine(i, { description: e.target.value })} />
                  </Labelled>
                  <Labelled label="Quantity" className="md:col-span-3">
                    <input className={fieldCls} inputMode="decimal" value={l.quantity} maxLength={14} disabled={!editable} onChange={(e) => setLine(i, { quantity: e.target.value })} />
                  </Labelled>
                  <Labelled label="Unit" className="md:col-span-3">
                    <input className={fieldCls} value={l.unit} maxLength={30} disabled={!editable} onChange={(e) => setLine(i, { unit: e.target.value })} />
                  </Labelled>
                </div>
                {editable && l.itemId ? (
                  <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => setLine(i, { itemId: null })}>
                    <X aria-hidden /> Not from the item list
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {editable ? (
            <Button type="button" variant="outline" className="mt-4" onClick={addLine}>
              <Plus aria-hidden /> Add a line
            </Button>
          ) : null}
        </Panel>

        <Panel title="Preferred vendors (optional)">
          <p className="mb-3 text-sm text-muted-foreground">If you would like the goods or the work to come from certain vendors, name them here. This is a hint for Purchase, who still ask for quotations and compare them.</p>
          {v.vendorIds.length ? (
            <ul className="mb-3 flex flex-wrap gap-2">
              {v.vendorIds.map((id) => (
                <li key={id} className="inline-flex items-center gap-1 rounded-full border bg-card py-1 pr-1 pl-3 text-sm">
                  <span className="wrap-anywhere">{nameOfVendor(id)}</span>
                  {editable ? (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${nameOfVendor(id)}`} onClick={() => setV((x) => ({ ...x, vendorIds: x.vendorIds.filter((y) => y !== id) }))}>
                      <X aria-hidden />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-3 text-sm text-muted-foreground">{editable ? "No vendor named." : "No preferred vendor was named."}</p>
          )}
          {editable ? (
            <Labelled label="Add a vendor">
              <select className={selectCls} value="" onChange={(e) => addVendor(e.target.value)}>
                <option value="">Choose a vendor</option>
                {data.vendors
                  .filter((x) => !v.vendorIds.includes(x.id))
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </select>
            </Labelled>
          ) : null}
        </Panel>

        <Panel title="Files">
          {files.length ? (
            <ul className="mb-3 flex flex-col gap-2">
              {files.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center gap-2">
                  <a href={`/api/files/${f.id}`} target="_blank" rel="noopener" className="inline-flex min-w-0 items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline">
                    <FileText className="size-4 shrink-0" aria-hidden /> <span className="wrap-anywhere">{f.name}</span>
                  </a>
                  {editable ? (
                    <Button type="button" variant="ghost" size="sm" onClick={() => setFiles((x) => x.filter((y) => y.id !== f.id))}>
                      Remove
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-3 text-sm text-muted-foreground">{editable ? "No file added yet." : "No files."}</p>
          )}
          {editable ? <FileDropzone env={uploadEnv} onUploaded={(up) => setFiles((x) => [...x, ...up.filter((u) => !x.some((y) => y.id === u.id)).map((u) => ({ id: u.id, name: u.name }))].slice(0, LIMIT.files))} /> : null}
        </Panel>

        <Panel title="Who approves (guidance)">
          {data.bands.length ? (
            <>
              <p className="mb-3 text-sm text-muted-foreground">From the Approval Form. This is guidance only: the approval table decides who approves.</p>
              <ul className="flex flex-col gap-2">
                {data.bands.map((b) => (
                  <li key={b.id} className={`rounded-xl border px-3 py-2 text-sm ${band?.id === b.id ? "border-primary bg-primary/5" : ""}`}>
                    <p className="font-medium">
                      {bandRange(b, formatINR)}
                      {band?.id === b.id ? " (this request)" : ""}
                    </p>
                    {b.method ? <p className="wrap-anywhere">Method: {b.method}</p> : null}
                    {b.signatories ? <p className="wrap-anywhere">Signatories: {b.signatories}</p> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No bands have been set up yet. Admin writes them in Settings &gt; Purchase.</p>
          )}
        </Panel>
      </div>

      {editable || data.can.ask ? (
        <div className="sticky bottom-0 z-10 -mx-4 mt-6 flex flex-wrap items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border">
          {editable ? (
            <Button type="button" disabled={pending || blocked} onClick={save}>
              Save
            </Button>
          ) : null}
          {editable && (isNew ? !blocked : data.can.ask) ? (
            <Button type="button" variant="outline" disabled={pending} onClick={saveAndAsk}>
              Save and send for approval
            </Button>
          ) : null}
          {!editable && data.can.ask ? (
            <Button type="button" disabled={pending} onClick={askOnly}>
              Send for approval
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
