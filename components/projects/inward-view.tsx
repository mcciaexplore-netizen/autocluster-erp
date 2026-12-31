"use client";

import { ArrowDownToLine, Info, Plus } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AttachedFiles, FilesToAttach, type AttachedFile } from "@/components/common/attached-files";
import { DateRangeFilter } from "@/components/common/date-range-filter";
import { EmptyState } from "@/components/common/empty-state";
import { HistoryButton } from "@/components/common/history-button";
import { useAskReason } from "@/components/common/reason-dialog";
import { Labelled, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cancelInwardAction, cancelLeadInwardAction, recordInwardAction, recordLeadInwardAction, returnLeadInwardAction } from "@/lib/actions/project-material";
import { inRange, type DateRange } from "@/lib/date-ranges";
import { formatDate } from "@/lib/format";
import type { InwardData, InwardRow } from "@/lib/projects-data";
import { blankItem, ItemsEditor, toLines, type ItemDraft, ReturnTag } from "./project-material-panel";
import { FormDialog, Tag, useAct } from "./ui";

/** The inward register: everything received for projects, newest first, with its inward number. Material Planning and Store record it. */
export function InwardView({ data }: { data: InwardData }) {
  const { pending, run } = useAct();
  const [dialog, askReason] = useAskReason();
  const [range, setRange] = useState<DateRange | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<"PROJECT" | "ENQUIRY">("PROJECT");
  const [projectId, setProjectId] = useState("");
  const [leadId, setLeadId] = useState("");
  const [back, setBack] = useState<InwardRow | null>(null);
  const [backOn, setBackOn] = useState(data.today);
  const [receivedOn, setReceivedOn] = useState(data.today);
  const [receivedBy, setReceivedBy] = useState("");
  const [note, setNote] = useState("");
  const [items, setItems] = useState<ItemDraft[]>([blankItem()]);
  const [files, setFiles] = useState<AttachedFile[]>([]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return data.rows.filter((r) => inRange(r.receivedOn, range) && (!s || `${r.number} ${r.ref} ${r.company}`.toLowerCase().includes(s)));
  }, [data.rows, range, q]);
  const cancel = async (r: InwardRow) => {
    const reason = await askReason({ title: `Cancel inward entry ${r.number}`, description: "The number stays used and is never given again.", confirmLabel: "Cancel entry" });
    if (reason) run(() => (r.leadId ? cancelLeadInwardAction(r.id, reason) : cancelInwardAction(r.id, reason)), "The entry was cancelled.");
  };
  return (
    <div className="flex flex-col gap-5">
      {dialog}
      {data.notice ? (
        <p role="status" className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{data.notice}</span>
        </p>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Labelled label="Find" className="w-64">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number, project or company" className="h-11" />
          </Labelled>
          <DateRangeFilter label="Date received" value={range} onChange={setRange} />
        </div>
        {data.canRecord ? (
          <Button type="button" onClick={() => setOpen(true)}>
            <Plus aria-hidden /> Record material in
          </Button>
        ) : null}
      </div>
      {!rows.length ? (
        <EmptyState icon={ArrowDownToLine} title="No entries" description={data.rows.length ? "No entry matches these filters." : "Nothing has been received yet."} />
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.id} className="rounded-2xl border bg-card p-4 text-sm wrap-anywhere">
              <p className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 text-base font-semibold text-primary">
                  {r.number} {r.cancelled ? <Tag tone="cancelled">Cancelled</Tag> : null}
                </span>
                <span className="min-w-0 text-muted-foreground">
                  {formatDate(r.receivedOn)} · received by {r.receivedByName}
                </span>
              </p>
              <p>
                {r.projectId ? (
                  <Link href={`/projects/${r.projectId}`} className="font-medium text-primary underline-offset-4 hover:underline">
                    Project {r.ref}
                  </Link>
                ) : (
                  <span className="font-medium">
                    Enquiry {r.ref} <Tag tone="info">Feasibility check, no project yet</Tag>
                  </span>
                )}{" "}
                - {r.company}
                {r.deptCode ? ` (${r.deptCode})` : ""}
              </p>
              <ul className="mt-1 list-disc pl-5">
                {r.items.map((i, k) => (
                  <li key={k}>
                    {i.description} - {Number(i.quantity)} {i.unit ?? ""} <ReturnTag item={i} />
                  </li>
                ))}
              </ul>
              {r.note ? <p className="mt-1 text-muted-foreground">{r.note}</p> : null}
              <AttachedFiles files={r.files} />
              {r.returnedOn ? <p>Sent back to the customer on {formatDate(r.returnedOn)}.</p> : null}
              {r.cancelReason ? <p className="text-muted-foreground">Cancelled: {r.cancelReason}</p> : null}
              <div className="mt-1 flex flex-wrap gap-1">
                {r.projectId ? <HistoryButton kind="inward_entry" id={r.id} name={`Inward ${r.number}`} /> : null}
                {data.canRecord && r.leadId && !r.cancelled && !r.returnedOn ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => {
                      setBackOn(data.today);
                      setBack(r);
                    }}
                  >
                    Sent back to the customer
                  </Button>
                ) : null}
                {data.canRecord && !r.cancelled && !r.returnedOn ? (
                  <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => cancel(r)}>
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
        description="What the customer sent, and what it is for. The inward number is given when you save."
        pending={pending}
        submitLabel={data.notice ? "Not set up yet" : "Save and give an inward number"}
        onSubmit={() => {
          if (data.notice) return;
          run(() => {
            const rest = { receivedOn, receivedBy: receivedBy || null, note, items: toLines(items), fileIds: files.map((f) => f.id) };
            return target === "PROJECT" ? recordInwardAction({ projectId, ...rest }) : recordLeadInwardAction({ leadId, ...rest });
          }, "Material recorded.", () => {
            setOpen(false);
            setItems([blankItem()]);
            setFiles([]);
            setNote("");
          });
        }}
      >
        {data.notice ? <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{data.notice}</p> : null}
        <Labelled label="What is it for?">
          <select className={selectCls} value={target} onChange={(e) => setTarget(e.target.value as "PROJECT" | "ENQUIRY")}>
            <option value="PROJECT">A project</option>
            <option value="ENQUIRY">A feasibility check of an enquiry (no project yet)</option>
          </select>
        </Labelled>
        {target === "PROJECT" ? (
          <Labelled label="Project">
            <select className={selectCls} value={projectId} onChange={(e) => setProjectId(e.target.value)} required>
              <option value="">Choose the project</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.ref} - {p.company}
                </option>
              ))}
            </select>
          </Labelled>
        ) : (
          <Labelled label="Enquiry" hint="When its project opens, this entry joins the project with the same number.">
            <select className={selectCls} value={leadId} onChange={(e) => setLeadId(e.target.value)} required>
              <option value="">Choose the enquiry</option>
              {data.enquiries.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.leadNo} - {l.company} ({l.title})
                </option>
              ))}
            </select>
          </Labelled>
        )}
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
      <FormDialog
        open={!!back}
        onOpenChange={(o) => !o && setBack(null)}
        title={`Send back the material of ${back?.number ?? ""}`}
        description="The customer gets the material back before any project."
        pending={pending}
        submitLabel="Save"
        onSubmit={() => back && run(() => returnLeadInwardAction(back.id, backOn), "Saved.", () => setBack(null))}
      >
        <Labelled label="Date it was sent back">
          <Input type="date" value={backOn} max={data.today} onChange={(e) => setBackOn(e.target.value)} className="h-11 sm:w-48" required />
        </Labelled>
      </FormDialog>
    </div>
  );
}
