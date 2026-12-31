"use client";

import { Ban, CheckCircle2, ExternalLink, FileText, Plus, Printer, Send } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useCan } from "@/components/auth/permissions-provider";
import { FileDropzone } from "@/components/common/file-dropzone";
import { HistoryButton } from "@/components/common/history-button";
import { PageHeader } from "@/components/common/page-header";
import { useAskReason } from "@/components/common/reason-dialog";
import { PartsList } from "@/components/common/parts-list";
import { fieldCls, FormDialog, stamp, Tag, useAct } from "@/components/projects/ui";
import { Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import {
  addEnquiryFilesAction,
  addEnquiryVendorsAction,
  cancelVendorEnquiryAction,
  closeVendorEnquiryAction,
  createVendorEnquiryAction,
  markEnquirySentAction,
  recordEnquiryReplyAction,
  removeEnquiryFileAction,
} from "@/lib/actions/purchase-enquiries";
import type { BlobEnv } from "@/lib/files";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { ENQUIRY_STATUS_LABEL, FEASIBLE, FEASIBLE_LABEL, MAX_VENDORS, QUESTION_MAX, VENDOR_STATUS_LABEL, type ReplyInput } from "@/lib/purchase/enquiries";
import type { EnquiryPageView, VendorAnswerRow, VendorEnquiryView } from "@/lib/purchase/enquiry-views";
import { paiseToRupees } from "@/lib/quotes/lines";

const FEASIBLE_TONE = { YES: "ok", PARTLY: "soon", NO: "late" } as const;
const VENDOR_TONE = { TO_SEND: "soon", SENT: "info", REPLIED: "ok" } as const;

// ---- Choosing vendors (to ask now, or to add later) ---------------------------------------------------------------------------------------

function VendorPicker({ choices, taken = [], picked, onChange }: { choices: EnquiryPageView["vendorChoices"]; taken?: string[]; picked: string[]; onChange: (ids: string[]) => void }) {
  const [find, setFind] = useState("");
  const shown = choices.filter((c) => !taken.includes(c.id) && c.name.toLowerCase().includes(find.trim().toLowerCase()));
  const toggle = (id: string) => onChange(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  return (
    <div className="flex flex-col gap-2">
      <input className={fieldCls} placeholder="Find a vendor" aria-label="Find a vendor" value={find} maxLength={60} onChange={(e) => setFind(e.target.value)} />
      <ul className="flex max-h-64 flex-col overflow-y-auto rounded-xl border">
        {shown.length ? (
          shown.map((c) => (
            <li key={c.id} className="border-b last:border-b-0">
              <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-base">
                <input type="checkbox" className="size-5 shrink-0" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
                <span className="min-w-0 wrap-anywhere">{c.name}</span>
              </label>
            </li>
          ))
        ) : (
          <li className="px-3 py-3 text-base text-muted-foreground">{choices.length ? "No vendor with this name." : "There is no active vendor yet. Add one in Purchase > Vendors."}</li>
        )}
      </ul>
      <p className="text-sm text-muted-foreground">
        {picked.length} chosen (up to {MAX_VENDORS}).
      </p>
    </div>
  );
}

// ---- Design files ---------------------------------------------------------------------------------------------------------------------------------

const DESIGN_HINT = "PDF, JPG, PNG, DWG, DXF, STEP, IGES or STL, up to 50 MB each. They go to every vendor asked. Check that no file or file name shows the customer's name.";

function DesignFiles({ files, onRemove, pending }: { files: { id: string; name: string }[]; onRemove?: (f: { id: string; name: string }) => void; pending?: boolean }) {
  if (!files.length) return null;
  return (
    <ul className="flex flex-col gap-1.5">
      {files.map((f) => (
        <li key={f.id} className="flex min-w-0 flex-wrap items-center gap-2 text-base font-normal">
          <a href={`/api/files/${f.id}`} target="_blank" rel="noopener" className="inline-flex min-w-0 items-center gap-1.5 text-primary underline-offset-4 hover:underline">
            <FileText className="size-4 shrink-0" aria-hidden /> <span className="wrap-anywhere">{f.name}</span>
          </a>
          {onRemove ? (
            <Button type="button" variant="ghost" size="sm" disabled={pending} aria-label={`Remove ${f.name}`} onClick={() => onRemove(f)}>
              Remove
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

// ---- Ask the vendors ----------------------------------------------------------------------------------------------------------------------------

function AskPanel({ data, uploadEnv }: { data: EnquiryPageView; uploadEnv: BlobEnv }) {
  const { pending, run } = useAct();
  const [question, setQuestion] = useState(data.draft);
  const [replyBy, setReplyBy] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [design, setDesign] = useState<{ id: string; name: string }[]>([]);
  return (
    <Panel title={data.enquiries.length ? "Ask more vendors (a new enquiry)" : "Ask the vendors"} icon={Send}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => createVendorEnquiryAction(data.lead.id, { question, replyBy: replyBy || null, vendorIds: picked, fileIds: design.map((f) => f.id) }),
            "The vendors are asked. Each question waits to be sent.",
            () => setPicked([]),
          );
        }}
      >
        <Labelled label="What you ask them" hint="Written from the items of the enquiry. Change it if you need to; no company's name or price goes in it.">
          <textarea className={textareaCls} rows={6} maxLength={QUESTION_MAX} value={question} onChange={(e) => setQuestion(e.target.value)} />
        </Labelled>
        <Labelled label="Answer wanted by (optional)">
          <input type="date" className={fieldCls} value={replyBy} onChange={(e) => setReplyBy(e.target.value)} />
        </Labelled>
        <div className="flex min-w-0 flex-col gap-1.5 text-base font-medium">
          <span>Design files (optional)</span>
          <DesignFiles files={design} onRemove={(f) => setDesign((l) => l.filter((x) => x.id !== f.id))} />
          <FileDropzone env={uploadEnv} hint={DESIGN_HINT} onUploaded={(f) => setDesign((l) => [...l, ...f.map(({ id, name }) => ({ id, name }))])} />
        </div>
        <div className="flex flex-col gap-1.5 text-base font-medium">
          <span>Vendors to ask</span>
          <VendorPicker choices={data.vendorChoices} picked={picked} onChange={setPicked} />
        </div>
        <div>
          <Button type="submit" disabled={pending || !picked.length}>
            {pending ? "Asking…" : `Ask ${picked.length || ""} vendor${picked.length === 1 ? "" : "s"}`.replace("Ask  ", "Ask ")}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

// ---- A vendor's answer ----------------------------------------------------------------------------------------------------------------------------

const emptyReply = (): ReplyInput => ({ feasible: "", price: "", leadDays: "", validTill: "", remark: "", fileId: null });

function ReplyDialog({ row, ref_, onOpenChange, uploadEnv }: { row: VendorAnswerRow; ref_: string; onOpenChange: (o: boolean) => void; uploadEnv: BlobEnv }) {
  const { pending, run } = useAct();
  const [v, setV] = useState<ReplyInput>(() =>
    row.status === "REPLIED"
      ? { feasible: row.feasible ?? "", price: row.pricePaise != null ? paiseToRupees(row.pricePaise) : "", leadDays: row.leadDays != null ? String(row.leadDays) : "", validTill: row.validTill ?? "", remark: row.remark, fileId: row.file?.id ?? null }
      : emptyReply(),
  );
  const [file, setFile] = useState<{ id: string; name: string } | null>(row.file);
  const set = (k: keyof ReplyInput, val: string) => setV((x) => ({ ...x, [k]: val }));
  const no = v.feasible === "NO";
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={row.status === "REPLIED" ? `Change the answer of ${row.vendorName}` : `Answer of ${row.vendorName}`}
      description={`${ref_}. What the vendor told you. This is not a quotation: a price is used in a quotation only after the PCS is approved.`}
      pending={pending}
      wide
      onSubmit={() => run(() => recordEnquiryReplyAction(row.id, { ...v, fileId: file?.id ?? null }), "The answer is saved.", () => onOpenChange(false))}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Labelled label="Can they do the work?" className="sm:col-span-2">
          <select className={selectCls} value={v.feasible} onChange={(e) => set("feasible", e.target.value)}>
            <option value="">Choose</option>
            {FEASIBLE.map((f) => (
              <option key={f} value={f}>
                {FEASIBLE_LABEL[f]}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled label="Their price (Rs)" hint={no ? "A vendor that cannot do it has no price." : "Leave empty if they gave none yet."}>
          <input className={fieldCls} inputMode="decimal" value={no ? "" : v.price} disabled={no} maxLength={20} onChange={(e) => set("price", e.target.value)} />
        </Labelled>
        <Labelled label="Days they need">
          <input className={fieldCls} inputMode="numeric" value={no ? "" : v.leadDays} disabled={no} maxLength={4} onChange={(e) => set("leadDays", e.target.value)} />
        </Labelled>
        <Labelled label="Price holds until">
          <input type="date" className={fieldCls} value={no ? "" : v.validTill} disabled={no} onChange={(e) => set("validTill", e.target.value)} />
        </Labelled>
        <Labelled label="Remark" className="sm:col-span-2">
          <textarea className={textareaCls} rows={2} maxLength={1000} value={v.remark} onChange={(e) => set("remark", e.target.value)} />
        </Labelled>
        <div className="flex min-w-0 flex-col gap-1.5 text-base font-medium sm:col-span-2">
          <span>The vendor&apos;s reply (file, optional)</span>
          {file ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                <FileText className="size-4 shrink-0" aria-hidden /> <span className="wrap-anywhere">{file.name}</span>
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setFile(null)}>
                Remove
              </Button>
            </div>
          ) : (
            <FileDropzone env={uploadEnv} multiple={false} onUploaded={(f) => setFile(f[0] ? { id: f[0].id, name: f[0].name } : null)} />
          )}
        </div>
      </div>
    </FormDialog>
  );
}

function AddVendorsDialog({ e, choices, onOpenChange }: { e: VendorEnquiryView; choices: EnquiryPageView["vendorChoices"]; onOpenChange: (o: boolean) => void }) {
  const { pending, run } = useAct();
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title={`Ask more vendors (${e.ref})`}
      description="They get the same question. A vendor already asked is not shown."
      submitLabel="Ask them"
      pending={pending}
      onSubmit={() => run(() => addEnquiryVendorsAction(e.id, picked), "The vendors are added.", () => onOpenChange(false))}
    >
      <VendorPicker choices={choices} taken={e.vendors.map((x) => x.vendorId)} picked={picked} onChange={setPicked} />
    </FormDialog>
  );
}

// ---- One vendor, and one enquiry ----------------------------------------------------------------------------------------------------------------

function AnswerLine({ row }: { row: VendorAnswerRow }) {
  if (row.status !== "REPLIED") return null;
  return (
    <div className="flex min-w-0 flex-col gap-1 text-base">
      <span className="flex flex-wrap items-center gap-2">
        {row.feasible ? <Tag tone={FEASIBLE_TONE[row.feasible]}>{FEASIBLE_LABEL[row.feasible]}</Tag> : null}
        {row.pricePaise != null ? <strong>{formatINR(row.pricePaise)}</strong> : <span className="text-muted-foreground">No price given</span>}
        {row.leadDays != null ? <span>{row.leadDays} days</span> : null}
        {row.validTill ? <span className="text-muted-foreground">price holds until {formatDate(row.validTill)}</span> : null}
      </span>
      {row.remark ? <span className="wrap-anywhere text-muted-foreground">{row.remark}</span> : null}
      {row.file ? (
        <a href={`/api/files/${row.file.id}`} target="_blank" rel="noopener" className="inline-flex min-w-0 items-center gap-1.5 text-primary underline-offset-4 hover:underline">
          <FileText className="size-4 shrink-0" aria-hidden /> <span className="wrap-anywhere">{row.file.name}</span>
        </a>
      ) : null}
    </div>
  );
}

function EnquiryBlock({ e, data, uploadEnv }: { e: VendorEnquiryView; data: EnquiryPageView; uploadEnv: BlobEnv }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const [reply, setReply] = useState<VendorAnswerRow | null>(null);
  const [adding, setAdding] = useState(false);
  const open = e.status === "OPEN";
  const manage = data.canManage && open;
  const waiting = e.vendors.filter((v) => v.status === "TO_SEND");
  return (
    <Panel
      title={`${e.ref} · ${ENQUIRY_STATUS_LABEL[e.status]}`}
      icon={Send}
      action={<HistoryButton kind="pur_enquiry" id={e.id} name={e.ref} />}
    >
      {reasonDialog}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-base whitespace-pre-line wrap-anywhere">{e.question}</p>
          <p className="text-sm text-muted-foreground">
            Asked by {e.createdByName} on {formatDate(e.createdAt)}
            {e.replyBy ? ` · answer wanted by ${formatDate(e.replyBy)}` : ""}
            {e.closedNote ? ` · ${e.status === "CANCELLED" ? "Cancelled" : "Closed"}: ${e.closedNote}` : ""}
          </p>
        </div>
        {e.files.length || manage ? (
          <div className="flex min-w-0 flex-col gap-1.5 text-base font-medium">
            <span>Design files for the vendors</span>
            <DesignFiles
              files={e.files}
              pending={pending}
              onRemove={
                manage
                  ? async (f) => {
                      const why = await askReason({ title: `Remove ${f.name}?`, description: "It no longer goes to the vendors. The history keeps its name.", confirmLabel: "Remove the file" });
                      if (why) run(() => removeEnquiryFileAction(e.id, f.id, why), "The file is removed.");
                    }
                  : undefined
              }
            />
            {manage ? <FileDropzone env={uploadEnv} hint={DESIGN_HINT} disabled={pending} onUploaded={(f) => f.length && run(() => addEnquiryFilesAction(e.id, f.map((x) => x.id)), "The design files are added.")} /> : null}
          </div>
        ) : null}
        <ul className="flex flex-col gap-3">
          {e.vendors.map((v) => (
            <li key={v.id} className="flex min-w-0 flex-col gap-2 rounded-xl border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="min-w-0 text-base wrap-anywhere">{v.vendorName}</strong>
                <Tag tone={VENDOR_TONE[v.status]}>{VENDOR_STATUS_LABEL[v.status]}</Tag>
              </div>
              {v.vendorEmail || v.vendorPhone ? <p className="text-sm text-muted-foreground wrap-anywhere">{[v.vendorEmail, v.vendorPhone].filter(Boolean).join(" · ")}</p> : null}
              {v.sentAt ? <p className="text-sm text-muted-foreground">Sent {stamp(v.sentAt)}</p> : null}
              <AnswerLine row={v} />
              <div className="flex flex-wrap gap-2">
                {open ? (
                  <Button asChild variant="outline" size="sm">
                    <a href={`/purchase/enquiries/${data.lead.id}/vendor/${v.id}/pdf`} target="_blank" rel="noopener">
                      <Printer aria-hidden /> Print copy
                    </a>
                  </Button>
                ) : null}
                {manage && v.status === "TO_SEND" ? (
                  <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => run(() => markEnquirySentAction(e.id, [v.id]), "Marked as sent.")}>
                    <CheckCircle2 aria-hidden /> Mark as sent
                  </Button>
                ) : null}
                {manage ? (
                  <Button type="button" size="sm" variant={v.status === "REPLIED" ? "ghost" : "default"} onClick={() => setReply(v)}>
                    {v.status === "REPLIED" ? "Change answer" : "Record answer"}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        {manage ? (
          <div className="flex flex-wrap gap-2">
            {waiting.length > 1 ? (
              <Button type="button" variant="outline" disabled={pending} onClick={() => run(() => markEnquirySentAction(e.id), "All marked as sent.")}>
                <CheckCircle2 aria-hidden /> Mark all as sent
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Ask more vendors
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={async () => {
                const note = await askReason({ title: `Close ${e.ref}`, description: "Closing keeps every answer. A short note (for example which vendor you chose) helps the next person.", confirmLabel: "Close it" });
                if (note) run(() => closeVendorEnquiryAction(e.id, note), "The enquiry is closed.");
              }}
            >
              <CheckCircle2 aria-hidden /> Close
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={async () => {
                const why = await askReason({ title: `Cancel ${e.ref}`, description: "Use this when the enquiry was made by mistake or is not needed any more.", confirmLabel: "Cancel the enquiry" });
                if (why) run(() => cancelVendorEnquiryAction(e.id, why), "The enquiry is cancelled.");
              }}
            >
              <Ban aria-hidden /> Cancel it
            </Button>
          </div>
        ) : null}
        {open && manage && waiting.length ? (
          <p className="text-sm text-muted-foreground">Email to vendors is not connected yet. Print the copy of each question, send it yourself, then press “Mark as sent”.</p>
        ) : null}
      </div>
      {reply ? <ReplyDialog key={reply.id} row={reply} ref_={e.ref} onOpenChange={(o) => (o ? null : setReply(null))} uploadEnv={uploadEnv} /> : null}
      {adding ? <AddVendorsDialog e={e} choices={data.vendorChoices} onOpenChange={(o) => (o ? null : setAdding(false))} /> : null}
    </Panel>
  );
}

// ---- The page -------------------------------------------------------------------------------------------------------------------------------------------

export function EnquiryWorkspace({ data, uploadEnv }: { data: EnquiryPageView; uploadEnv: BlobEnv }) {
  const can = useCan();
  const l = data.lead;
  return (
    <>
      <PageHeader
        title={`${l.leadNo} · Vendor enquiries`}
        description={
          <span className="wrap-anywhere">
            {l.title} · {l.companyName}
            {l.why ? ` · ${l.why}` : ""}
            {l.movedAt ? ` · sent to Purchase ${formatDate(l.movedAt)}${l.movedByName ? ` by ${l.movedByName}` : ""}` : ""}
          </span>
        }
        actions={
          can("crm.view") ? (
            <Button asChild variant="outline">
              <Link href={`/crm/enquiries/${l.id}`}>
                <ExternalLink aria-hidden /> Open the enquiry
              </Link>
            </Button>
          ) : null
        }
      />
      <div className="flex flex-col gap-5">
        <p className="rounded-xl border border-sky-300 bg-sky-50 px-4 py-3 text-base text-sky-950">
          An answer kept here is not a quotation and needs no approval. Before a quotation uses a vendor&apos;s price, the price comparison statement (PCS) is still approved as usual.
        </p>
        {data.parts.length ? (
          <Panel title="Who does each part" icon={FileText}>
            <p className="mb-2 text-base text-muted-foreground">Ask the vendors only about the parts marked Vendor. The lab does the others.</p>
            <PartsList parts={data.parts} />
          </Panel>
        ) : null}
        {!l.isOutsourced ? <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-950">This enquiry does not need a vendor now (it may have been taken back in-house). The enquiries made earlier are kept below.</p> : null}
        {!l.open && l.isOutsourced ? <p className="rounded-xl border px-4 py-3 text-base">This enquiry is already won or lost, so no new vendor is asked.</p> : null}
        {data.enquiries.map((e) => (
          <EnquiryBlock key={e.id} e={e} data={data} uploadEnv={uploadEnv} />
        ))}
        {data.canManage && data.canStart ? <AskPanel key={data.enquiries.length} data={data} uploadEnv={uploadEnv} /> : null}
        {!data.canManage ? <p className="text-base text-muted-foreground">You can read this page. Asking vendors and recording answers needs Purchase&apos;s quotation right.</p> : null}
      </div>
    </>
  );
}
