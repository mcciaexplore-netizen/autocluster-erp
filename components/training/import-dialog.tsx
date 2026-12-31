"use client";

import { Download, Upload } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { FormDialog } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { checkTrainingImportAction, importTrainingAction } from "@/lib/actions/training";
import { IMPORT_TOO_BIG, MAX_IMPORT_BYTES } from "@/lib/crm/import";
import { IMPORT_KINDS, type ImportResult, type ImportRow, MAX_ROWS } from "@/lib/training/columns";

/** An Excel import in one dialog: the template, the file, what is right and wrong in it, then the good rows are saved. */
export function ImportDialog({ programmeId, onClose }: { programmeId: string | null; onClose: () => void }) {
  const kind = programmeId === null ? "list" : "people";
  const { one, many } = IMPORT_KINDS[kind];
  const [checked, setChecked] = useState<{ rows: ImportRow[]; result: ImportResult } | null>(null);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const word = (n: number) => `${n} ${n === 1 ? one : many}`;
  const upload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) return void toast.error(IMPORT_TOO_BIG);
    const form = new FormData();
    form.set("file", file);
    start(async () => {
      const r = await checkTrainingImportAction(programmeId, form);
      if (input.current) input.current.value = "";
      if (!r.ok) return void toast.error(r.message);
      setChecked(r.data);
    });
  };
  const save = () => {
    if (!checked) return void input.current?.click();
    if (!checked.result.good) return void toast.error("None of these rows can be imported. Fix the file and choose it again.");
    start(async () => {
      const r = await importTrainingAction(programmeId, checked.rows);
      if (!r.ok) return void toast.error(r.message);
      toast.success(`${word(r.data.good)} added`);
      onClose();
    });
  };
  return (
    <FormDialog open wide onOpenChange={(o) => !o && onClose()} title={`Import ${many} from Excel`} description={`Up to ${MAX_ROWS} rows, one ${one} in each. Nothing is saved until you press Import.`} submitLabel={checked ? `Import ${word(checked.result.good)}` : "Choose the file"} pending={pending} onSubmit={save}>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline"><a href={`/training/import-template${kind === "people" ? "?for=people" : ""}`} download><Download aria-hidden /> Download the template</a></Button>
        {checked ? <Button type="button" variant="outline" disabled={pending} onClick={() => input.current?.click()}><Upload aria-hidden /> Choose another file</Button> : null}
      </div>
      <input ref={input} type="file" accept=".xlsx,.csv" className="sr-only" aria-label="The filled-in file" tabIndex={-1} onChange={(e) => upload(e.target.files?.[0])} />
      {checked ? (
        <div className="text-base">
          <p><strong>{word(checked.result.good)}</strong> can be added.{checked.result.bad.length ? ` ${checked.result.bad.length} ${checked.result.bad.length === 1 ? "row has a problem and is" : "rows have a problem and are"} left out:` : ""}</p>
          {checked.result.bad.length ? (
            <ul className="mt-2 max-h-72 divide-y overflow-y-auto rounded-xl border">
              {checked.result.bad.map((b) => <li key={b.rowNo} className="p-3 wrap-anywhere"><span className="font-medium">Row {b.rowNo}{b.name ? `, ${b.name}` : ""}:</span> {b.problem}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}
    </FormDialog>
  );
}
