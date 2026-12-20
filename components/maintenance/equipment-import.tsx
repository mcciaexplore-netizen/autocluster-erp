"use client";

import { AlertCircle, CheckCircle2, Download, Loader2, Upload } from "lucide-react";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { equipmentProblemRowsAction, importEquipmentAction, previewEquipmentImportAction } from "@/lib/actions/maintenance-equipment";
import { IMPORT_TOO_BIG, MAX_IMPORT_BYTES } from "@/lib/crm/import";
import { LIMIT } from "@/lib/maintenance/limits";
import type { ImportPreviewRow } from "@/lib/maintenance/views";

type State =
  | { step: "choose" }
  | { step: "preview"; fileName: string; rows: ImportPreviewRow[]; skippedExample: boolean }
  | { step: "done"; added: number; bad: ImportPreviewRow[] };

/** "Import machines": 1. download the template, 2. upload it filled in (.xlsx or .csv), 3. preview every row, 4. import the good rows. */
export function EquipmentImport() {
  const [state, setState] = useState<State>({ step: "choose" });
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const upload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) return void toast.error(IMPORT_TOO_BIG);
    const form = new FormData();
    form.set("file", file);
    start(async () => {
      const r = await previewEquipmentImportAction(form);
      if (fileRef.current) fileRef.current.value = "";
      if (!r.ok) return void toast.error(r.message);
      setState({ step: "preview", ...r.data });
    });
  };

  const downloadProblems = (rows: ImportPreviewRow[]) =>
    start(async () => {
      const r = await equipmentProblemRowsAction(rows.map((x) => ({ rowNo: x.rowNo, raw: x.raw })));
      if (!r.ok) return void toast.error(r.message);
      const bytes = Uint8Array.from(atob(r.data.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = r.data.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    });

  const importGood = (s: Extract<State, { step: "preview" }>) =>
    start(async () => {
      const r = await importEquipmentAction(
        s.rows.filter((x) => x.ok).map((x) => ({ rowNo: x.rowNo, raw: x.raw })),
        s.fileName,
      );
      if (!r.ok) return void toast.error(r.message);
      toast.success(`${r.data.added} ${r.data.added === 1 ? "machine" : "machines"} imported`);
      setState({ step: "done", added: r.data.added, bad: s.rows.filter((x) => !x.ok) });
    });

  if (state.step === "choose")
    return (
      <ol className="flex max-w-2xl flex-col gap-4">
        <li className="rounded-2xl border bg-card p-5">
          <p className="font-medium">1. Download the template</p>
          <p className="mb-3 text-sm text-muted-foreground">It has the right columns, a made-up example row, a “How to fill” sheet and a “Lists” sheet with the departments and facilities to use.</p>
          <Button asChild variant="outline">
            <a href="/api/maintenance/import-template" download>
              <Download aria-hidden /> Download Excel template
            </a>
          </Button>
        </li>
        <li className="rounded-2xl border bg-card p-5">
          <p className="font-medium">2. Upload the filled file</p>
          <p className="mb-3 text-sm text-muted-foreground">An Excel file (.xlsx) or a .csv file, one machine per row, up to {LIMIT.importRows} rows. Nothing is saved until you have checked the rows in the next step.</p>
          <input ref={fileRef} type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="sr-only" id="machine-import-file" onChange={(e) => upload(e.target.files?.[0])} disabled={pending} />
          <Button asChild disabled={pending}>
            <label htmlFor="machine-import-file" className="cursor-pointer">
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />} Choose the file
            </label>
          </Button>
        </li>
      </ol>
    );

  if (state.step === "done")
    return (
      <div className="flex max-w-2xl flex-col gap-4">
        <div className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            {state.added} {state.added === 1 ? "machine was" : "machines were"} added.
          </p>
        </div>
        {state.bad.length ? (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            <span className="min-w-0 flex-1">
              {state.bad.length} {state.bad.length === 1 ? "row was" : "rows were"} not imported. Download {state.bad.length === 1 ? "it" : "them"}, fix the problems listed, and import the file again.
            </span>
            <Button size="sm" variant="outline" className="bg-white" disabled={pending} onClick={() => downloadProblems(state.bad)}>
              <Download aria-hidden /> Download problem rows
            </Button>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setState({ step: "choose" })}>
            Import another file
          </Button>
          <Button asChild>
            <Link href="/maintenance/machines">See the machines</Link>
          </Button>
        </div>
      </div>
    );

  const s = state;
  const good = s.rows.filter((r) => r.ok);
  const bad = s.rows.filter((r) => !r.ok);
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <p className="text-sm wrap-anywhere">
        <strong>{s.fileName}</strong>: {s.rows.length} {s.rows.length === 1 ? "row" : "rows"}. <span className="font-medium text-emerald-700">{good.length} ready to import</span>
        {bad.length ? (
          <>
            , <span className="font-medium text-red-700">{bad.length} with problems</span>
          </>
        ) : null}
        .{s.skippedExample ? " The example row was skipped." : ""}
      </p>

      {bad.length ? (
        <section aria-labelledby="bad-h" className="rounded-2xl border border-red-200 bg-red-50/60 p-3">
          <h2 id="bad-h" className="mb-2 flex items-center gap-1.5 font-semibold text-red-800">
            <AlertCircle className="size-4" aria-hidden /> Rows with problems (not imported)
          </h2>
          <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto text-sm">
            {bad.map((r) => (
              <li key={r.rowNo} className="rounded-lg bg-white p-2">
                <p className="font-medium wrap-anywhere">
                  Row {r.rowNo}
                  {r.name ? `: ${r.name}` : ""}
                </p>
                <ul className="list-disc pl-5 text-red-800">
                  {r.problems.map((p) => (
                    <li key={p} className="wrap-anywhere">
                      {p.replace(/^Row \d+: /, "").replace(/^./, (c) => c.toUpperCase())}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {good.length ? (
        <section aria-labelledby="good-h" className="rounded-2xl border bg-card p-3">
          <h2 id="good-h" className="mb-2 flex items-center gap-1.5 font-semibold text-emerald-800">
            <CheckCircle2 className="size-4" aria-hidden /> Ready to import
          </h2>
          <ul className="max-h-72 divide-y overflow-y-auto text-sm">
            {good.map((r) => (
              <li key={r.rowNo} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-3">
                <span className="text-muted-foreground tabular-nums sm:w-14 sm:shrink-0">Row {r.rowNo}</span>
                <span className="min-w-0 font-medium wrap-anywhere sm:flex-1">
                  {r.equipmentId ? `${r.equipmentId}, ` : ""}
                  {r.name}
                </span>
                <span className="text-muted-foreground">{r.dept}</span>
                <span className="text-muted-foreground wrap-anywhere">Calibration {r.calibration}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => setState({ step: "choose" })} disabled={pending}>
          Choose another file
        </Button>
        {bad.length ? (
          <Button variant="outline" onClick={() => downloadProblems(bad)} disabled={pending}>
            <Download aria-hidden /> Download problem rows
          </Button>
        ) : null}
        <Button onClick={() => importGood(s)} disabled={pending || !good.length}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
          {good.length ? `Import ${good.length} good ${good.length === 1 ? "row" : "rows"}` : "Nothing to import"}
        </Button>
      </div>
    </div>
  );
}
