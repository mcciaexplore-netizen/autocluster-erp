"use client";

import { Download, FileSpreadsheet } from "lucide-react";
import { useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm";
import { fieldCls, Tag } from "@/components/projects/ui";
import { Labelled, Panel, selectCls } from "@/components/quotations/ui";
import { Button } from "@/components/ui/button";
import { importItemMasterAction, previewItemMasterAction, type MasterPreview } from "@/lib/actions/purchase-import";
import { emptyMapping, importSummary, STATUS_WORDS, type CheckedMasterRow, type MasterMapping, type MasterStatus } from "@/lib/purchase/item-master";
import type { PurchaseSettingsView } from "@/lib/purchase/views";
import { cn } from "@/lib/utils";

const PAGE = 100;
const TONE: Record<MasterStatus, "ok" | "info" | "plain" | "late"> = { ADD: "ok", FILL: "info", SKIP: "plain", PROBLEM: "late" };

const csvCell = (v: string) => `"${v.replace(/"/g, '""')}"`;

/** The skipped and problem rows as a CSV file, made in the browser from what the preview showed. Nothing is sent anywhere. */
function downloadList(rows: CheckedMasterRow[]) {
  const head = ["Row", "ItemNo", "ItemDesc", "Item_Group", "StoreName", "TariffHeadNo", "What happens", "Why"];
  const body = rows.map((r) => [String(r.rowNo), r.itemNo, r.desc, r.group, r.store, r.tariff, STATUS_WORDS[r.status], r.reason].map(csvCell).join(","));
  const blob = new Blob(["\uFEFF" + [head.map(csvCell).join(","), ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "Item-import-skipped-and-problem-rows.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function ItemMasterImport({ choices }: { choices: PurchaseSettingsView["choices"] }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [mapping, setMapping] = useState<MasterMapping>(emptyMapping());
  const [preview, setPreview] = useState<MasterPreview | null>(null);
  const [checkedWith, setCheckedWith] = useState("");
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState<"ALL" | MasterStatus | "SERVICES">("ADD");
  const [shown, setShown] = useState(PAGE);
  const [result, setResult] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [confirmDialog, confirm] = useConfirm();

  const mappingKey = JSON.stringify(mapping);
  const stale = !!preview && checkedWith !== `${file?.name}|${file?.size}|${mappingKey}`;
  const form = () => {
    const f = new FormData();
    f.set("file", file!);
    f.set("mapping", mappingKey);
    return f;
  };

  function check() {
    if (!file) {
      toast.error("Please choose the file first.");
      return;
    }
    start(async () => {
      const r = await previewItemMasterAction(form());
      if (!r.ok) {
        toast.error(r.message);
        return;
      }
      setPreview(r.data);
      setCheckedWith(`${file.name}|${file.size}|${mappingKey}`);
      setTicked(new Set(r.data.check.rows.filter((x) => x.tickedByDefault).map((x) => x.rowNo)));
      setResult(null);
      setShown(PAGE);
    });
  }

  const rows = useMemo(() => {
    if (!preview) return [];
    return preview.check.rows.filter((r) => (filter === "ALL" ? true : filter === "SERVICES" ? r.service : r.status === filter));
  }, [preview, filter]);
  const canTick = (r: CheckedMasterRow) => r.status === "ADD" || r.status === "FILL";
  const tickedCount = preview ? preview.check.rows.filter((r) => canTick(r) && ticked.has(r.rowNo)).length : 0;
  const toggle = (rowNo: number) =>
    setTicked((s) => {
      const n = new Set(s);
      if (n.has(rowNo)) n.delete(rowNo);
      else n.add(rowNo);
      return n;
    });
  const setAllShown = (on: boolean) =>
    setTicked((s) => {
      const n = new Set(s);
      for (const r of rows) {
        if (!canTick(r)) continue;
        if (on) n.add(r.rowNo);
        else n.delete(r.rowNo);
      }
      return n;
    });

  async function runImport() {
    if (!preview || !file) return;
    const ok = await confirm({
      title: `Import ${tickedCount} ticked row${tickedCount === 1 ? "" : "s"}?`,
      description: "New items are added. For an item number that is already there, only empty fields are filled in: nothing typed in the ERP is changed. This cannot be undone in one step.",
      confirmLabel: "Import",
    });
    if (!ok) return;
    start(async () => {
      const f = form();
      f.set("ticked", JSON.stringify([...ticked]));
      const r = await importItemMasterAction(f);
      if (!r.ok) {
        toast.error(r.message);
        return;
      }
      setResult(importSummary(r.data));
      toast.success("Imported.");
      setPreview(null);
      setFile(null);
      if (input.current) input.current.value = "";
    });
  }

  const group = (name: string) => mapping.groups[name] ?? { deptCode: null, categoryId: null };
  const setGroup = (name: string, p: Partial<{ deptCode: string | null; categoryId: string | null }>) => setMapping((m) => ({ ...m, groups: { ...m.groups, [name]: { ...group(name), ...p } } }));
  const c = preview?.check;

  return (
    <Panel title="Item master import" icon={FileSpreadsheet}>
      {confirmDialog}
      <p className="mb-4 text-sm text-muted-foreground">
        Choose an Excel (.xlsx) or CSV file with the columns ItemNo, ItemDesc, Item_Group, StoreName and TariffHeadNo. Checking the file saves nothing. An item number the ERP already has is never added again, and nothing typed in the ERP is overwritten: only empty fields are filled in.
      </p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-base font-medium">
          <span>File</span>
          <input
            ref={input}
            type="file"
            accept=".xlsx,.csv"
            className={cn(fieldCls, "py-2")}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setPreview(null);
              setMapping(emptyMapping());
              setResult(null);
            }}
          />
        </label>
        <Button type="button" onClick={check} disabled={!file || pending}>
          {preview ? "Check again" : "Check the file"}
        </Button>
      </div>
      {result ? <p className="mt-4 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-emerald-950" role="status">{result}</p> : null}

      {preview && c ? (
        <div className="mt-6 flex flex-col gap-5">
          <div>
            <h3 className="mb-2 text-base font-semibold">What the items get</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <Labelled label="Unit (the file has none)">
                <select className={selectCls} value={mapping.unitId} onChange={(e) => setMapping((m) => ({ ...m, unitId: e.target.value }))}>
                  <option value="">Choose a unit</option>
                  {choices.units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
              </Labelled>
              <Labelled label="Item category for all items">
                <select className={selectCls} value={mapping.categoryId} onChange={(e) => setMapping((m) => ({ ...m, categoryId: e.target.value }))}>
                  <option value="">Choose a category</option>
                  {choices.categories.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </Labelled>
            </div>
            {c.groups.length ? (
              <div className="mt-4">
                <p className="mb-2 text-sm text-muted-foreground">Each Item_Group of the file can have its own department and item category. The StoreName becomes “where it is kept”.</p>
                <ul className="flex flex-col gap-2">
                  {c.groups.map((g) => (
                    <li key={g.name} className="grid gap-2 rounded-xl border p-3 sm:grid-cols-[1fr_12rem_12rem] sm:items-center">
                      <p className="min-w-0 text-sm font-medium wrap-anywhere">
                        {g.name} <span className="font-normal text-muted-foreground">({g.rows} rows)</span>
                      </p>
                      <select className={selectCls} aria-label={`Department for ${g.name}`} value={group(g.name).deptCode ?? ""} onChange={(e) => setGroup(g.name, { deptCode: e.target.value || null })}>
                        <option value="">No department</option>
                        {choices.departments.map((d) => (
                          <option key={d.code} value={d.code}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                      <select className={selectCls} aria-label={`Item category for ${g.name}`} value={group(g.name).categoryId ?? ""} onChange={(e) => setGroup(g.name, { categoryId: e.target.value || null })}>
                        <option value="">Same as for all</option>
                        {choices.categories.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      </select>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {stale ? <p className="mt-3 text-sm text-amber-900">You changed the file or these choices. Press “Check again” to see what would happen.</p> : null}
            {c.mappingProblem ? <p className="mt-3 text-sm text-red-800">{c.mappingProblem}</p> : null}
          </div>

          <div className="flex flex-wrap items-center gap-2" role="status">
            <Tag tone="ok">{c.counts.add} to add</Tag>
            <Tag tone="info">{c.counts.fill} to fill in</Tag>
            <Tag tone="plain">{c.counts.skip} skipped</Tag>
            <Tag tone="late">{c.counts.problem} with problems</Tag>
            <Tag tone="soon">{c.counts.services} services (not ticked)</Tag>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select className={cn(selectCls, "sm:w-60")} value={filter} aria-label="Show rows" onChange={(e) => { setFilter(e.target.value as typeof filter); setShown(PAGE); }}>
              <option value="ADD">To add</option>
              <option value="FILL">To fill in</option>
              <option value="SKIP">Skipped</option>
              <option value="PROBLEM">With problems</option>
              <option value="SERVICES">Services (SAC)</option>
              <option value="ALL">All rows</option>
            </select>
            <Button type="button" variant="outline" size="sm" onClick={() => setAllShown(true)}>
              Tick all shown
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setAllShown(false)}>
              Untick all shown
            </Button>
            <Button type="button" variant="ghost" size="sm" className="sm:ml-auto" onClick={() => downloadList(c.rows.filter((r) => r.status === "SKIP" || r.status === "PROBLEM"))}>
              <Download aria-hidden /> Skipped and problem rows (CSV)
            </Button>
          </div>

          {!rows.length ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-muted-foreground">No rows to show here.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {rows.slice(0, shown).map((r) => (
                <li key={r.rowNo} className="flex gap-3 rounded-xl border bg-card p-3">
                  {canTick(r) ? (
                    <input type="checkbox" className="mt-1 size-5 shrink-0 accent-[var(--primary)]" checked={ticked.has(r.rowNo)} onChange={() => toggle(r.rowNo)} aria-label={`Import row ${r.rowNo}`} />
                  ) : (
                    <span className="size-5 shrink-0" aria-hidden />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Tag tone={TONE[r.status]}>{STATUS_WORDS[r.status]}</Tag>
                      {r.service ? <Tag tone="soon">Service</Tag> : null}
                      <span className="font-medium wrap-anywhere">{r.itemNo || "(no number)"}</span>
                      <span className="text-sm text-muted-foreground">row {r.rowNo}</span>
                    </p>
                    <p className="mt-1 wrap-anywhere">{r.desc}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground wrap-anywhere">
                      {[r.group && `Group: ${r.group}`, r.store && `Store: ${r.store}`, r.tariff && `Tariff: ${r.tariff}`].filter(Boolean).join(" · ")}
                    </p>
                    {r.reason ? <p className="mt-1 text-sm wrap-anywhere">{r.reason}</p> : null}
                    {r.warnings.map((w) => (
                      <p key={w} className="mt-1 text-sm text-amber-900 wrap-anywhere">
                        {w}
                      </p>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {rows.length > shown ? (
            <Button type="button" variant="outline" onClick={() => setShown((n) => n + PAGE)}>
              Show {Math.min(PAGE, rows.length - shown)} more ({rows.length - shown} left)
            </Button>
          ) : null}

          <div className="flex flex-wrap items-center gap-3 border-t pt-4">
            <Button type="button" onClick={runImport} disabled={pending || stale || !!c.mappingProblem || !tickedCount}>
              Import {tickedCount} ticked row{tickedCount === 1 ? "" : "s"}
            </Button>
            {stale ? <span className="text-sm text-muted-foreground">Check the file again first.</span> : null}
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
