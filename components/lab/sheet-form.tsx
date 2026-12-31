"use client";

import { Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useAskReason } from "@/components/common/reason-dialog";
import { useAct } from "@/components/projects/ui";
import { textareaCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { approveSheetAction, checkSheetAction, saveSheetAction, sendBackSheetAction } from "@/lib/actions/lab-jobcard";
import { calibrationState, calibrationWarnings } from "@/lib/lab/calibration";
import { amendLabel } from "@/lib/lab/jobcard";
import { LIMIT } from "@/lib/lab/limits";
import { calcValues, equipmentIds, outOfRange, packEquipment, rangeState, rangeText } from "@/lib/lab/sheet";
import type { SheetRowValues, TemplateField } from "@/lib/lab/types";
import type { SheetView } from "@/lib/lab/views";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ChangesBlock, ControlFooter, DocBar, DocStatus, Notice, ReadOnlyNote, SheetHead, SignBlock } from "./chrome";

const BAD = "border-red-500 bg-red-50 text-red-900";

export function SheetForm({ data }: { data: SheetView }) {
  const { pending, run } = useAct();
  const [reasonDialog, askReason] = useAskReason();
  const editable = data.can.edit;
  const def = data.definition;
  const [header, setHeader] = useState<Record<string, string>>(data.headerValues);
  const [test, setTest] = useState<Record<string, string>>(data.testValues);
  const [rows, setRows] = useState<Record<string, SheetRowValues[]>>(data.rows);

  const signer: Record<string, string> = { tested_by: data.testedByName, checked_by: data.checkedByName ?? "", approved_by: data.approvedByName ?? "" };
  const picked = useMemo(() => {
    const f = def.headerFields.find((x) => x.type === "equipment");
    const ids = f ? equipmentIds(header[f.key]) : [];
    return ids.map((i) => data.equipmentChoices.find((c) => c.id === i) ?? data.equipment.find((c) => c.id === i)).filter((x): x is NonNullable<typeof x> => !!x);
  }, [def, header, data.equipmentChoices, data.equipment]);
  const testDate = header["start_date"] || data.testDate;
  const warnings = calibrationWarnings(picked, /^\d{4}-\d{2}-\d{2}$/.test(testDate) ? testDate : data.testDate, formatDate);
  const out = outOfRange(def, header, test, rows);

  async function save() {
    let reason: string | undefined;
    if (data.status !== "DRAFT") {
      const r = await askReason({
        title: data.status === "APPROVED" ? `Change this approved data sheet? It becomes Amendment ${amendLabel(data.amendNo + 1)}.` : "Change this checked data sheet?",
        description: "It goes back to a draft and has to be checked again. Please say why.",
        confirmLabel: "Change and save",
      });
      if (!r) return;
      reason = r;
    }
    run(() => saveSheetAction(data.id, { headerValues: header, testValues: test, rows }, reason), "Saved.");
  }

  const fieldInput = (f: TemplateField, values: Record<string, string>, set: (k: string, v: string) => void) => {
    const v = values[f.key] ?? "";
    const state = f.type === "number" ? rangeState(v, f.min, f.max) : "none";
    const bad = state === "low" || state === "high" || state === "notNumber";
    if (f.type === "signer") return <div className="flex min-h-11 items-center rounded-xl border bg-muted/40 px-3 text-base wrap-anywhere">{signer[f.key] || <span className="text-sm text-muted-foreground">Filled in when it is done</span>}</div>;
    if (f.type === "equipment") {
      const ids = equipmentIds(v);
      return (
        <div className="flex flex-col gap-1.5 rounded-xl border p-2">
          {data.equipmentChoices.length === 0 ? <p className="text-sm text-muted-foreground">No machines on the facility list yet (Settings &gt; Quotations).</p> : null}
          {data.equipmentChoices.map((o) => {
            const st = calibrationState(o.calibrationDueOn, /^\d{4}-\d{2}-\d{2}$/.test(testDate) ? testDate : data.testDate);
            return (
              <label key={o.id} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-5 shrink-0"
                  checked={ids.includes(o.id)}
                  disabled={!editable}
                  onChange={(e) => set(f.key, packEquipment(e.target.checked ? [...ids, o.id] : ids.filter((x) => x !== o.id)))}
                />
                <span className="min-w-0 wrap-anywhere">
                  {o.name}
                  {o.machineCode ? ` (${o.machineCode})` : ""} · calibration due {o.calibrationDueOn ? formatDate(o.calibrationDueOn) : "not set"}
                  {st !== "OK" ? <span className="ml-1 font-medium text-red-700">{st === "MISSING" ? "no date" : "expired"}</span> : null}
                </span>
              </label>
            );
          })}
        </div>
      );
    }
    const common = { disabled: !editable, "aria-label": f.label, className: cn(bad && BAD) };
    if (f.type === "longtext") return <textarea {...common} className={cn(textareaCls, bad && BAD)} rows={2} maxLength={LIMIT.text} value={v} onChange={(e) => set(f.key, e.target.value)} />;
    return (
      <>
        <Input {...common} type={f.type === "date" ? "date" : f.type === "time" ? "time" : "text"} inputMode={f.type === "number" ? "decimal" : undefined} maxLength={LIMIT.cell} value={v} onChange={(e) => set(f.key, e.target.value)} />
        {f.min != null || f.max != null ? (
          <span className={cn("text-xs font-normal", bad ? "font-medium text-red-700" : "text-muted-foreground")}>
            Acceptable: {rangeText(f.min, f.max, f.unit)}
            {bad ? " (outside the range)" : ""}
          </span>
        ) : null}
      </>
    );
  };

  const fieldGrid = (list: TemplateField[], values: Record<string, string>, set: (k: string, v: string) => void) => (
    <div className="grid gap-3 sm:grid-cols-2">
      {list.map((f) => (
        <div key={f.key} className={cn("flex min-w-0 flex-col gap-1 text-sm font-medium", (f.type === "longtext" || f.type === "equipment") && "sm:col-span-2")}>
          <span className="text-muted-foreground">
            {f.label}
            {f.unit ? ` (${f.unit})` : ""}
          </span>
          {fieldInput(f, values, set)}
        </div>
      ))}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <h1 className="text-2xl font-semibold wrap-anywhere">Raw data sheet: {data.testName}</h1>
        <DocStatus status={data.status} amendNo={data.amendNo} />
        <span className="text-sm text-muted-foreground">
          <Link href={`/lab/job-cards/${data.cardId}`} className="font-medium text-primary underline-offset-2 hover:underline">
            Job card
          </Link>{" "}
          ·{" "}
          <Link href={`/projects/${data.projectId}`} className="font-medium text-primary underline-offset-2 hover:underline">
            {data.projectRef}
          </Link>
        </span>
      </div>
      <DocBar kind="lab_sheet" id={data.id} name={data.testName} status={data.status} can={data.can} acts={{ check: checkSheetAction, approve: approveSheetAction, sendBack: sendBackSheetAction }} pdf={`/lab/sheets/${data.id}/pdf`}>
        {editable ? (
          <Button type="button" variant="secondary" disabled={pending} onClick={save}>
            {pending ? "Saving…" : "Save"}
          </Button>
        ) : null}
      </DocBar>
      {warnings.length ? (
        <Notice tone="warn">
          <strong>Calibration:</strong>
          <ul className="mt-1 list-disc pl-5">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {out.length ? (
        <Notice tone="warn">
          <strong>{out.length} reading{out.length === 1 ? " is" : "s are"} outside the acceptable range</strong> (they are marked in red; nothing is blocked):
          <ul className="mt-1 list-disc pl-5">
            {out.slice(0, 8).map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
          {out.length > 8 ? <p className="mt-1">…and {out.length - 8} more.</p> : null}
        </Notice>
      ) : null}
      {!editable ? <ReadOnlyNote what="data sheet" /> : null}
      {editable && data.status === "APPROVED" ? <Notice>Approved. A change now is an amendment and needs a reason.</Notice> : null}

      <article className="rounded-2xl border bg-card p-4 sm:p-6 print:border-0 print:p-0">
        <SheetHead org={data.org} title={`Raw data sheet: ${data.templateName}`}>
          {data.control.formNo ? <p className="text-sm text-muted-foreground">{data.control.formNo}</p> : null}
        </SheetHead>
        <div className="mt-4">{fieldGrid(def.headerFields, header, (k, v) => setHeader((h) => ({ ...h, [k]: v })))}</div>
        {def.testFields.length ? (
          <div className="mt-4">
            <h3 className="mb-2 text-base font-semibold text-primary">{data.templateName === "General" ? "Test details" : `${data.templateName} test details`}</h3>
            {fieldGrid(def.testFields, test, (k, v) => setTest((h) => ({ ...h, [k]: v })))}
          </div>
        ) : null}
        {def.tables.map((t) => {
          const list = rows[t.key] ?? [];
          const calc = calcValues(t, list);
          const setCell = (i: number, key: string, v: string) => setRows((m) => ({ ...m, [t.key]: (m[t.key] ?? []).map((r, j) => (j === i ? { ...r, [key]: v } : r)) }));
          return (
            <section key={t.key} className="mt-5">
              <h3 className="mb-2 text-base font-semibold text-primary">{t.title}</h3>
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full min-w-[36rem] text-left text-sm">
                  <thead className="bg-muted/50 align-bottom text-xs text-muted-foreground">
                    <tr>
                      <th className="px-2 py-2">#</th>
                      {t.columns.map((c) => (
                        <th key={c.key} className="px-2 py-2 font-medium">
                          {c.label}
                          {c.unit ? ` (${c.unit})` : ""}
                          {c.min != null || c.max != null ? <span className="block font-normal">{rangeText(c.min, c.max, c.unit)}</span> : null}
                        </th>
                      ))}
                      {editable ? <th className="px-2 py-2 print:hidden" /> : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {list.map((r, i) => (
                      <tr key={i}>
                        <td className="px-2 py-1.5 text-muted-foreground">{i + 1}</td>
                        {t.columns.map((c) => {
                          if (c.calc) return <td key={c.key} className="px-2 py-1.5 font-medium">{calc[i]?.[c.key] ?? ""}</td>;
                          const v = r[c.key] ?? "";
                          const st = c.type === "number" ? rangeState(v, c.min, c.max) : "none";
                          const bad = st === "low" || st === "high" || st === "notNumber";
                          return (
                            <td key={c.key} className="px-1.5 py-1">
                              <Input
                                aria-label={`${t.title}, row ${i + 1}, ${c.label}`}
                                title={bad ? `Outside the acceptable range (${rangeText(c.min, c.max, c.unit)})` : undefined}
                                className={cn(c.type === "number" ? "min-w-24" : c.type === "date" || c.type === "time" ? "min-w-32" : "min-w-44", bad && BAD)}
                                type={c.type === "date" ? "date" : c.type === "time" ? "time" : "text"}
                                inputMode={c.type === "number" ? "decimal" : undefined}
                                maxLength={LIMIT.cell}
                                value={v}
                                disabled={!editable}
                                onChange={(e) => setCell(i, c.key, e.target.value)}
                              />
                            </td>
                          );
                        })}
                        {editable ? (
                          <td className="px-1.5 py-1 print:hidden">
                            <Button type="button" variant="ghost" size="icon" aria-label={`Remove row ${i + 1}`} onClick={() => setRows((m) => ({ ...m, [t.key]: (m[t.key] ?? []).filter((_, j) => j !== i) }))}>
                              <Trash2 className="size-4" aria-hidden />
                            </Button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                    {list.length === 0 ? (
                      <tr>
                        <td className="px-3 py-3 text-muted-foreground" colSpan={t.columns.length + 2}>
                          No rows yet.
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
              {editable ? (
                <Button type="button" variant="outline" size="sm" className="mt-2 print:hidden" onClick={() => list.length < LIMIT.rows && setRows((m) => ({ ...m, [t.key]: [...(m[t.key] ?? []), {}] }))}>
                  <Plus className="size-4" aria-hidden /> Add a row
                </Button>
              ) : null}
            </section>
          );
        })}
        <SignBlock signs={data.signs} />
        <ControlFooter control={data.control} org={data.org} showOffice />
      </article>
      <ChangesBlock changes={data.changes} />
      {reasonDialog}
    </div>
  );
}
