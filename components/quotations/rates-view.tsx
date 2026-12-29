"use client";

import { BadgePercent, FileSignature, Pencil, Plus, ScrollText, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { useCan } from "@/components/auth/permissions-provider";
import { FileDropzone } from "@/components/common/file-dropzone";
import { useAskReason } from "@/components/common/reason-dialog";
import { Chip, Labelled, Panel, selectCls, textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { addCardRateAction, addContractAction, addSpecialRateAction, endContractAction, endRateAction, updateCardRateAction } from "@/lib/actions/quote-rates";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/pricing";
import { paiseToRupees, rupeesToPaise } from "@/lib/quotes/lines";
import { unitOf } from "@/lib/quotes/units";
import type { BlobEnv } from "@/lib/files";
import type { RatesPage } from "@/lib/quotes-data";

type Rate = RatesPage["rates"][number];
type Mode = { kind: "CARD" | "SPECIAL"; edit: Rate | null } | null;

/** Customer rate cards, special rates and rate contracts. A special rate goes to approval table row 1, a contract to row 17. */
export function RatesView({ data, today, uploadEnv }: { data: RatesPage; today: string; uploadEnv: BlobEnv }) {
  const router = useRouter();
  const can = useCan();
  const canEdit = can("quotes.rates");
  const [company, setCompany] = useState("");
  const [mode, setMode] = useState<Mode>(null);
  const [contractOpen, setContractOpen] = useState(false);
  const [pending, start] = useTransition();
  const [reasonDialog, askReason] = useAskReason();

  const rates = data.rates.filter((r) => !company || r.companyId === company);
  const cards = rates.filter((r) => r.kind === "CARD");
  const specials = rates.filter((r) => r.kind === "SPECIAL");
  const contracts = data.contracts.filter((c) => !company || c.companyId === company);

  const endRate = (r: Rate) =>
    start(async () => {
      const reason = await askReason({ title: `End the rate for ${r.facility}?`, description: "It stays in the list as ended, so old quotations still show where their rate came from.", confirmLabel: "End the rate" });
      if (!reason) return;
      const res = await endRateAction(r.id, reason);
      if (!res.ok) return void toast.error(res.message);
      toast.success("Rate ended.");
      router.refresh();
    });
  const endContract = (id: string, title: string) =>
    start(async () => {
      const reason = await askReason({ title: `End the contract "${title}"?`, confirmLabel: "End the contract" });
      if (!reason) return;
      const res = await endContractAction(id, reason);
      if (!res.ok) return void toast.error(res.message);
      toast.success("Contract ended.");
      router.refresh();
    });

  const rateTable = (list: Rate[], kind: "CARD" | "SPECIAL") =>
    list.length === 0 ? (
      <p className="text-sm text-muted-foreground">{kind === "CARD" ? "No rate card line yet." : "No special rate yet."}</p>
    ) : (
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-left text-base">
          <thead className="bg-secondary/60 text-sm">
            <tr>
              <th className="px-3 py-2">Customer</th>
              <th className="px-3 py-2">Facility</th>
              <th className="px-3 py-2 text-right">Rate</th>
              <th className="px-3 py-2">Valid</th>
              <th className="px-3 py-2">Status</th>
              {canEdit ? <th className="px-3 py-2 text-right">Actions</th> : null}
            </tr>
          </thead>
          <tbody className="divide-y">
            {list.map((r) => (
              <tr key={r.id}>
                <td className="px-3 py-2">{r.companyName}</td>
                <td className="px-3 py-2">
                  {r.facility}
                  {r.deptCode ? <span className="text-sm text-muted-foreground"> ({r.deptCode})</span> : null}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatINR(r.ratePaise)}
                  <span className="block text-xs font-normal text-muted-foreground">{unitOf(data.facilities.find((f) => f.name.trim().toLowerCase() === r.facility.trim().toLowerCase() && (!r.deptCode || f.deptCode === r.deptCode))?.unitCode).per}</span>
                </td>
                <td className="px-3 py-2 text-sm">
                  {formatDate(r.validFrom)} to {r.validTo ? formatDate(r.validTo) : "no end date"}
                </td>
                <td className="px-3 py-2">
                  <Chip status={r.status} label={r.status === "WAITING" ? "Waiting for approval" : undefined} />
                </td>
                {canEdit ? (
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      {kind === "CARD" && r.status === "ACTIVE" ? (
                        <Button type="button" variant="ghost" size="icon-sm" onClick={() => setMode({ kind: "CARD", edit: r })} aria-label={`Change the rate for ${r.facility}`}>
                          <Pencil />
                        </Button>
                      ) : null}
                      {r.status === "ACTIVE" ? (
                        <Button type="button" variant="ghost" size="icon-sm" onClick={() => endRate(r)} disabled={pending} aria-label={`End the rate for ${r.facility}`}>
                          <Trash2 />
                        </Button>
                      ) : null}
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );

  return (
    <div className="flex flex-col gap-6">
      {reasonDialog}
      <div className="max-w-md">
        <Labelled label="Customer">
          <select className={selectCls} value={company} onChange={(e) => setCompany(e.target.value)} aria-label="Customer">
            <option value="">All customers</option>
            {data.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Labelled>
      </div>

      <Panel
        title="Customer rate cards"
        icon={ScrollText}
        action={
          canEdit ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setMode({ kind: "CARD", edit: null })}>
              <Plus aria-hidden /> Add a rate
            </Button>
          ) : null
        }
      >
        <p className="mb-3 text-sm text-muted-foreground">A rate per facility, agreed for one customer, with the dates it is valid. It is used in place of the facility list while it is valid.</p>
        {rateTable(cards, "CARD")}
      </Panel>

      <Panel
        title="Special rates"
        icon={BadgePercent}
        action={
          canEdit && data.canAskSpecial ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setMode({ kind: "SPECIAL", edit: null })}>
              <Plus aria-hidden /> Ask for a special rate
            </Button>
          ) : null
        }
      >
        <p className="mb-3 text-sm text-muted-foreground">
          A special rate is asked for by the head of the department and approved by the AGM, then the MD. It is used only once it is approved.
          {canEdit && !data.canAskSpecial ? " You are not one of the people the approval table lets ask for it, so you can only see them here." : ""}
        </p>
        {rateTable(specials, "SPECIAL")}
      </Panel>

      <Panel
        title="Rate contracts"
        icon={FileSignature}
        action={
          canEdit && data.canAskContract ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setContractOpen(true)}>
              <Plus aria-hidden /> Add a contract
            </Button>
          ) : null
        }
      >
        {canEdit && !data.canAskContract ? (
          <p className="mb-3 text-sm text-muted-foreground">You are not one of the people the approval table lets ask for a rate contract, so you can only see them here.</p>
        ) : null}
        {contracts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No rate contract yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {contracts.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-medium">{c.title}</p>
                  <p className="text-sm text-muted-foreground">
                    {c.companyName} · {formatDate(c.validFrom)} to {c.validTo ? formatDate(c.validTo) : "no end date"}
                  </p>
                  {c.note ? <p className="text-sm">{c.note}</p> : null}
                  {c.fileId ? (
                    <a className="text-sm text-primary underline" href={`/api/files/${c.fileId}`} target="_blank" rel="noreferrer">
                      Open the contract file
                    </a>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <Chip status={c.status} label={c.status === "WAITING" ? "Waiting for approval" : undefined} />
                  {canEdit && c.status === "ACTIVE" ? (
                    <Button type="button" variant="ghost" size="icon-sm" onClick={() => endContract(c.id, c.title)} disabled={pending} aria-label={`End the contract ${c.title}`}>
                      <Trash2 />
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {mode ? <RateDialog key={`${mode.kind}-${mode.edit?.id ?? "new"}`} mode={mode} onClose={() => setMode(null)} data={data} today={today} defaultCompany={company} onDone={() => router.refresh()} /> : null}
      {contractOpen ? <ContractDialog onClose={() => setContractOpen(false)} data={data} today={today} defaultCompany={company} uploadEnv={uploadEnv} onDone={() => router.refresh()} /> : null}
    </div>
  );
}

function RateDialog({ mode, onClose, data, today, defaultCompany, onDone }: { mode: NonNullable<Mode>; onClose: () => void; data: RatesPage; today: string; defaultCompany: string; onDone: () => void }) {
  const e = mode.edit;
  const [companyId, setCompanyId] = useState(e?.companyId ?? defaultCompany);
  const [deptCode, setDeptCode] = useState(e?.deptCode ?? "");
  const [facility, setFacility] = useState(e?.facility ?? "");
  const [rate, setRate] = useState(e ? paiseToRupees(e.ratePaise) : "");
  const [validFrom, setValidFrom] = useState(e?.validFrom ?? today);
  const [validTo, setValidTo] = useState(e?.validTo ?? "");
  const [note, setNote] = useState(e?.note ?? "");
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const facilities = useMemo(() => data.facilities.filter((f) => !deptCode || f.deptCode === deptCode), [data.facilities, deptCode]);
  const needsReason = mode.kind === "SPECIAL" || !!e;
  const save = () =>
    start(async () => {
      const input = { companyId, deptCode: deptCode || null, facility, ratePaise: rupeesToPaise(rate) ?? 0, validFrom, validTo: validTo || null, note: note || null };
      const r = e ? await updateCardRateAction(e.id, input, reason) : mode.kind === "CARD" ? await addCardRateAction(input) : await addSpecialRateAction(input, reason);
      if (!r.ok) return void toast.error(r.message);
      toast.success(mode.kind === "SPECIAL" ? "Sent for approval. You can follow it in My approvals." : e ? "Rate changed." : "Rate added.");
      onClose();
      onDone();
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{e ? "Change the rate" : mode.kind === "CARD" ? "Add a rate card line" : "Ask for a special rate"}</DialogTitle>
          <DialogDescription>{mode.kind === "SPECIAL" ? "The rate is used only after it is approved (HOD, then AGM, then MD)." : "The rate agreed for this customer, per the unit of the facility."}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Labelled label="Customer">
            <select className={selectCls} value={companyId} onChange={(x) => setCompanyId(x.target.value)} disabled={!!e} aria-label="Customer">
              <option value="">Choose the customer</option>
              {data.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="Department">
            <select className={selectCls} value={deptCode} onChange={(x) => setDeptCode(x.target.value)} aria-label="Department">
              <option value="">Any department</option>
              {data.departments.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="Facility">
            <Input list="rate-facilities" value={facility} onChange={(x) => setFacility(x.target.value)} maxLength={200} />
            <datalist id="rate-facilities">
              {facilities.map((f) => (
                <option key={`${f.deptCode}-${f.name}`} value={f.name} />
              ))}
            </datalist>
          </Labelled>
          <div className="grid gap-3 sm:grid-cols-3">
            <Labelled label={`Rate ${unitOf(data.facilities.find((f) => f.name.trim().toLowerCase() === facility.trim().toLowerCase() && (!deptCode || f.deptCode === deptCode))?.unitCode).per} (Rs)`}>
              <Input inputMode="decimal" value={rate} onChange={(x) => setRate(x.target.value.replace(/[^0-9.,]/g, ""))} />
            </Labelled>
            <Labelled label="Valid from">
              <Input type="date" value={validFrom} onChange={(x) => setValidFrom(x.target.value)} />
            </Labelled>
            <Labelled label="Valid to (optional)">
              <Input type="date" value={validTo} onChange={(x) => setValidTo(x.target.value)} />
            </Labelled>
          </div>
          <Labelled label="Note (optional)">
            <Input value={note} onChange={(x) => setNote(x.target.value)} maxLength={500} />
          </Labelled>
          {needsReason ? (
            <Labelled label={e ? "Why are you changing it?" : "Why this rate?"}>
              <textarea className={textareaCls} rows={2} value={reason} onChange={(x) => setReason(x.target.value)} maxLength={600} />
            </Labelled>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={pending || !companyId}>
            {mode.kind === "SPECIAL" ? "Send for approval" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ContractDialog({ onClose, data, today, defaultCompany, uploadEnv, onDone }: { onClose: () => void; data: RatesPage; today: string; defaultCompany: string; uploadEnv: BlobEnv; onDone: () => void }) {
  const [companyId, setCompanyId] = useState(defaultCompany);
  const [title, setTitle] = useState("");
  const [validFrom, setValidFrom] = useState(today);
  const [validTo, setValidTo] = useState("");
  const [note, setNote] = useState("");
  const [fileId, setFileId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      const r = await addContractAction({ companyId, title, validFrom, validTo: validTo || null, note: note || null, fileId }, reason);
      if (!r.ok) return void toast.error(r.message);
      toast.success("Sent for approval. You can follow it in My approvals.");
      onClose();
      onDone();
    });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add a rate contract</DialogTitle>
          <DialogDescription>A contract with agreed rates for a period. It is approved first (approval table row 17) and used once approved.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Labelled label="Customer">
            <select className={selectCls} value={companyId} onChange={(x) => setCompanyId(x.target.value)} aria-label="Customer">
              <option value="">Choose the customer</option>
              {data.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="Title">
            <Input value={title} onChange={(x) => setTitle(x.target.value)} maxLength={200} />
          </Labelled>
          <div className="grid gap-3 sm:grid-cols-2">
            <Labelled label="Valid from">
              <Input type="date" value={validFrom} onChange={(x) => setValidFrom(x.target.value)} />
            </Labelled>
            <Labelled label="Valid to (optional)">
              <Input type="date" value={validTo} onChange={(x) => setValidTo(x.target.value)} />
            </Labelled>
          </div>
          <Labelled label="Note (optional)">
            <Input value={note} onChange={(x) => setNote(x.target.value)} maxLength={1000} />
          </Labelled>
          <div>
            <p className="mb-1 font-medium">Contract file (optional)</p>
            {fileId ? <p className="text-sm text-emerald-700">File attached.</p> : <FileDropzone env={uploadEnv} multiple={false} onUploaded={(f) => setFileId(f[0]?.id ?? null)} id="contract-file" />}
          </div>
          <Labelled label="Why this contract?">
            <textarea className={textareaCls} rows={2} value={reason} onChange={(x) => setReason(x.target.value)} maxLength={600} />
          </Labelled>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={pending || !companyId}>
            Send for approval
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
