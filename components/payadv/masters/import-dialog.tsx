"use client";

import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { importStaffAction, importVendorsAction, previewStaffImportAction, previewVendorImportAction, staffProblemRowsAction, vendorProblemRowsAction, type ImportPreview } from "@/lib/payadv/actions/import";
import { MAX_STAFF_IMPORT_ROWS } from "@/lib/payadv/import/staff";
import { IMPORT_TOO_BIG, MAX_IMPORT_BYTES } from "@/lib/payadv/import/table";
import { MAX_VENDOR_IMPORT_ROWS } from "@/lib/payadv/import/vendors";

type Kind = "staff" | "vendors";

const TEXT: Record<Kind, { title: string; what: string; one: string; many: string; templateHref: string; templateHelp: string; maxRows: number }> = {
  staff: {
    title: "Import staff",
    what: "Add many staff members at once, or update the roster, from an Excel or CSV file.",
    one: "person",
    many: "people",
    templateHref: "/api/payment-desk/staff/import-template",
    templateHelp: "It has the right columns, an example row, and a “Lists” sheet with your departments, branches, designations and Recommending Authorities. Names must match them: unknown names are never created.",
    maxRows: MAX_STAFF_IMPORT_ROWS,
  },
  vendors: {
    title: "Import vendors",
    what: "Add many vendors at once, or update the vendor master, from an Excel or CSV file.",
    one: "vendor",
    many: "vendors",
    templateHref: "/api/payment-desk/vendors/import-template",
    templateHelp: "It has the right columns and an example row. A vendor already in the master (same GSTIN, else the same name) is updated with the cells you fill in.",
    maxRows: MAX_VENDOR_IMPORT_ROWS,
  },
};

type State = { step: "choose" } | { step: "preview"; file: File; preview: ImportPreview } | { step: "done"; added: number; updated: number };

/**
 * "Import from Excel / CSV": 1. download the template, 2. upload it filled in, 3. check every row (problems in
 * plain words), 4. import. All-or-nothing: if any row has a problem nothing can be imported; problem rows
 * can be downloaded to fix. The file is sent again for the import and checked again on the server.
 */
export function ImportDialog({ kind, open, onOpenChange }: { kind: Kind; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const t = TEXT[kind];
  const [state, setState] = useState<State>({ step: "choose" });
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const preview = kind === "staff" ? previewStaffImportAction : previewVendorImportAction;
  const save = kind === "staff" ? importStaffAction : importVendorsAction;
  const problems = kind === "staff" ? staffProblemRowsAction : vendorProblemRowsAction;
  const formOf = (file: File) => {
    const form = new FormData();
    form.set("file", file);
    return form;
  };

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) setTimeout(() => setState({ step: "choose" }), 200);
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) return void toast.error(IMPORT_TOO_BIG);
    start(async () => {
      const r = await preview(formOf(file));
      if (fileRef.current) fileRef.current.value = "";
      if (!r.ok) return void toast.error(r.message);
      setState({ step: "preview", file, preview: r.data });
    });
  };

  const downloadProblems = (file: File) =>
    start(async () => {
      const r = await problems(formOf(file));
      if (!r.ok) return void toast.error(r.message);
      const bytes = Uint8Array.from(atob(r.data.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = r.data.fileName;
      a.dataset.skipUnsaved = "";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    });

  const importAll = (file: File) =>
    start(async () => {
      const r = await save(formOf(file));
      if (!r.ok) return void toast.error(r.message);
      toast.success(`${r.data.added + r.data.updated} ${r.data.added + r.data.updated === 1 ? t.one : t.many} saved`);
      router.refresh();
      setState({ step: "done", ...r.data });
    });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSpreadsheet className="size-5" aria-hidden /> {t.title}
          </DialogTitle>
          <DialogDescription>{t.what}</DialogDescription>
        </DialogHeader>

        {state.step === "choose" ? (
          <ol className="flex flex-col gap-4">
            <li className="rounded-xl border p-4">
              <p className="font-medium">1. Download the template</p>
              <p className="mb-3 text-sm text-muted-foreground">{t.templateHelp}</p>
              <Button asChild variant="outline">
                <a href={t.templateHref} download data-skip-unsaved>
                  <Download aria-hidden /> Download Excel template
                </a>
              </Button>
            </li>
            <li className="rounded-xl border p-4">
              <p className="font-medium">2. Upload the filled file</p>
              <p className="mb-3 text-sm text-muted-foreground">
                One {t.one} per row, up to {t.maxRows} rows. An Excel (.xlsx) or .csv file. Nothing is saved until you have checked the rows in the next step, and nothing is saved at all if any row has a problem.
              </p>
              <input ref={fileRef} type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" className="sr-only" id={`pa-import-file-${kind}`} onChange={(e) => upload(e.target.files?.[0])} />
              <Button asChild disabled={pending}>
                <label htmlFor={`pa-import-file-${kind}`} className="cursor-pointer">
                  {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />} Choose file
                </label>
              </Button>
            </li>
          </ol>
        ) : null}

        {state.step === "preview" ? <Preview kind={kind} file={state.file} preview={state.preview} pending={pending} onImport={() => importAll(state.file)} onProblems={() => downloadProblems(state.file)} onBack={() => setState({ step: "choose" })} /> : null}

        {state.step === "done" ? (
          <div className="flex flex-col gap-4">
            <p className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0" aria-hidden />
              <span>
                Done. {state.added} added{state.updated ? `, ${state.updated} updated` : ""}.
              </span>
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setState({ step: "choose" })}>
                Import another file
              </Button>
              <Button onClick={() => close(false)}>Done</Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function Preview({ kind, file, preview, pending, onImport, onProblems, onBack }: { kind: Kind; file: File; preview: ImportPreview; pending: boolean; onImport: () => void; onProblems: () => void; onBack: () => void }) {
  const t = TEXT[kind];
  const bad = preview.rows.filter((r) => !r.ok);
  const good = preview.rows.filter((r) => r.ok);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">
        <strong>{file.name}</strong>: {preview.rows.length} {preview.rows.length === 1 ? "row" : "rows"}.{" "}
        {bad.length ? (
          <span className="font-medium text-red-700">
            {bad.length} {bad.length === 1 ? "row has a problem" : "rows have problems"}
          </span>
        ) : (
          <span className="font-medium text-emerald-700">
            All rows are correct: {preview.toAdd} to add{preview.toUpdate ? `, ${preview.toUpdate} to update` : ""}
          </span>
        )}
        .{preview.skippedExample ? " The example row was skipped." : ""}
      </p>

      {bad.length ? (
        <>
          <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Nothing is saved until every row is correct. Fix the problems below in your file and upload it again.</p>
          <section aria-labelledby="pa-bad-h" className="rounded-xl border border-red-200 bg-red-50/60 p-3">
            <h3 id="pa-bad-h" className="mb-2 flex items-center gap-1.5 font-semibold text-red-800">
              <AlertCircle className="size-4" aria-hidden /> Rows with problems
            </h3>
            <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto text-sm">
              {bad.map((r) => (
                <li key={r.rowNo} className="rounded-lg bg-white p-2">
                  <p className="font-medium">
                    Row {r.rowNo}
                    {r.name ? `: ${r.name}` : ""}
                  </p>
                  <ul className="list-disc pl-5 text-red-800">
                    {r.problems.map((p) => (
                      <li key={p}>{p.replace(/^Row \d+: /, "").replace(/^./, (c) => c.toUpperCase())}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : (
        <section aria-labelledby="pa-good-h" className="rounded-xl border p-3">
          <h3 id="pa-good-h" className="mb-2 flex items-center gap-1.5 font-semibold text-emerald-800">
            <CheckCircle2 className="size-4" aria-hidden /> Ready to import
          </h3>
          <ul className="max-h-48 divide-y overflow-y-auto text-sm">
            {good.map((r) => (
              <li key={r.rowNo} className="flex flex-wrap items-baseline gap-x-2 py-1.5">
                <span className="w-14 shrink-0 text-muted-foreground tabular-nums">Row {r.rowNo}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                <span className="rounded-full border px-2 text-xs">{r.action === "add" ? "New" : "Update"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onBack} disabled={pending}>
          Choose another file
        </Button>
        {bad.length ? (
          <Button variant="outline" onClick={onProblems} disabled={pending}>
            <Download aria-hidden /> Download problem rows
          </Button>
        ) : null}
        <Button onClick={onImport} disabled={pending || bad.length > 0 || !good.length}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
          {bad.length ? "Fix the problems first" : `Import ${good.length} ${good.length === 1 ? t.one : t.many}`}
        </Button>
      </div>
    </div>
  );
}
