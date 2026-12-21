"use client";

import { Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { selectCls } from "@/components/quotations/ui";
import { useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { readReportSheetAction } from "@/lib/actions/lab-report";
import { calibrationState } from "@/lib/lab/calibration";
import { LIMIT } from "@/lib/lab/limits";
import { emptyReportTest, type ObsTable, type ReportEquipment, type ReportTest } from "@/lib/lab/types";
import type { EquipmentOption, ReportView } from "@/lib/lab/views";
import { cn } from "@/lib/utils";

const MAX_COLUMNS = 20;
const MAX_TESTS = 10;

/**
 * The observation table of a test: the columns (taken from the test's data sheet template; a heading may be corrected) and one row for each
 * reading. Scrolls inside its own box, so a wide table never pushes the page sideways.
 */
export function ObservationEditor({ table, onChange, readOnly, label }: { table: ObsTable; onChange: (t: ObsTable) => void; readOnly: boolean; label: string }) {
  const setCol = (i: number, p: Partial<ObsTable["columns"][number]>) => onChange({ ...table, columns: table.columns.map((c, j) => (j === i ? { ...c, ...p } : c)) });
  const setCell = (ri: number, key: string, v: string) => onChange({ ...table, rows: table.rows.map((r, j) => (j === ri ? { ...r, [key]: v } : r)) });
  const addColumn = () => {
    if (table.columns.length >= MAX_COLUMNS) return;
    let n = table.columns.length + 1;
    while (table.columns.some((c) => c.key === `c${n}`)) n++;
    onChange({ ...table, columns: [...table.columns, { key: `c${n}`, label: "", unit: "" }] });
  };
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[30rem] text-left text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="w-12 px-2 py-2">Sr. No</th>
              {table.columns.map((c, i) => (
                <th key={c.key} className="min-w-32 px-1.5 py-1.5 align-top">
                  <Input aria-label={`${label}, heading of column ${i + 1}`} placeholder="Heading" value={c.label} maxLength={100} disabled={readOnly} onChange={(e) => setCol(i, { label: e.target.value })} />
                  <div className="mt-1 flex items-center gap-1">
                    <Input aria-label={`${label}, unit of column ${i + 1}`} placeholder="Unit" value={c.unit} maxLength={30} disabled={readOnly} onChange={(e) => setCol(i, { unit: e.target.value })} />
                    {!readOnly ? (
                      <Button type="button" variant="ghost" size="icon" aria-label={`Remove column ${i + 1}`} onClick={() => onChange({ columns: table.columns.filter((_, j) => j !== i), rows: table.rows })}>
                        <X className="size-4" aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                </th>
              ))}
              {!readOnly ? <th className="w-10 px-1 print:hidden" /> : null}
            </tr>
          </thead>
          <tbody className="divide-y">
            {table.rows.map((row, ri) => (
              <tr key={ri} className="align-top">
                <td className="px-2 py-2 text-muted-foreground">{ri + 1}</td>
                {table.columns.map((c, ci) => (
                  <td key={c.key} className="px-1.5 py-1">
                    <Input aria-label={`${label}, row ${ri + 1}, ${c.label || `column ${ci + 1}`}`} value={row[c.key] ?? ""} maxLength={LIMIT.cell} disabled={readOnly} onChange={(e) => setCell(ri, c.key, e.target.value)} />
                  </td>
                ))}
                {!readOnly ? (
                  <td className="px-1 py-1 print:hidden">
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove row ${ri + 1}`} onClick={() => onChange({ ...table, rows: table.rows.filter((_, j) => j !== ri) })}>
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </td>
                ) : null}
              </tr>
            ))}
            {table.rows.length === 0 ? (
              <tr>
                <td className="px-3 py-3 text-muted-foreground" colSpan={table.columns.length + 2}>
                  {table.columns.length ? "No readings yet." : "No table yet: read it from a data sheet, or add a column."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {!readOnly ? (
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button type="button" variant="outline" size="sm" disabled={!table.columns.length || table.rows.length >= LIMIT.rows} onClick={() => onChange({ ...table, rows: [...table.rows, Object.fromEntries(table.columns.map((c) => [c.key, ""]))] })}>
            <Plus className="size-4" aria-hidden /> Add a row
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={table.columns.length >= MAX_COLUMNS} onClick={addColumn}>
            Add a column
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The machines of one test: picked from the facility list (name, ID and calibration date come from it) or typed. */
function EquipmentEditor({ list, onChange, facilities, deptCode, readOnly, day }: { list: ReportEquipment[]; onChange: (l: ReportEquipment[]) => void; facilities: EquipmentOption[]; deptCode: string | null; readOnly: boolean; day: string }) {
  const [pick, setPick] = useState("");
  const upd = (i: number, p: Partial<ReportEquipment>) => onChange(list.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div className="flex flex-col gap-2">
      {list.map((e, i) => {
        const st = calibrationState(e.calibrationDueOn, day);
        return (
          <div key={i} className="grid gap-2 sm:grid-cols-[1fr_9rem_10rem_auto] sm:items-start">
            <Input aria-label={`Machine ${i + 1}`} placeholder="Equipment" value={e.name} maxLength={LIMIT.short} disabled={readOnly || !!e.facilityId} onChange={(ev) => upd(i, { name: ev.target.value })} />
            <Input aria-label={`Machine ID ${i + 1}`} placeholder="Machine ID" value={e.machineCode} maxLength={60} disabled={readOnly || !!e.facilityId} onChange={(ev) => upd(i, { machineCode: ev.target.value })} />
            <div>
              <Input aria-label={`Calibration due date ${i + 1}`} type="date" value={e.calibrationDueOn ?? ""} disabled={readOnly || !!e.facilityId} className={cn(st !== "OK" && "border-red-500 bg-red-50")} onChange={(ev) => upd(i, { calibrationDueOn: ev.target.value || null })} />
              {st !== "OK" ? <span className="text-xs font-medium text-red-700">{st === "MISSING" ? "No date" : "Before the test date"}</span> : null}
            </div>
            {!readOnly ? (
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove machine ${i + 1}`} onClick={() => onChange(list.filter((_, j) => j !== i))}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            ) : null}
          </div>
        );
      })}
      {!readOnly ? (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <select className={`${selectCls} max-w-72`} aria-label="Add a machine from the facility list" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Add a machine from the facility list…</option>
            {facilities
              .filter((f) => !deptCode || f.deptCode === deptCode)
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                  {f.machineCode ? ` (${f.machineCode})` : ""}
                </option>
              ))}
          </select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!pick}
            onClick={() => {
              const f = facilities.find((x) => x.id === pick);
              if (f && list.length < 20) onChange([...list, { facilityId: f.id, name: f.name, machineCode: f.machineCode, calibrationDueOn: f.calibrationDueOn, details: "" }]);
              setPick("");
            }}
          >
            <Plus className="size-4" aria-hidden /> Add
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => list.length < 20 && onChange([...list, { facilityId: null, name: "", machineCode: "", calibrationDueOn: null, details: "" }])}>
            Add other equipment
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The tests of a sample-wise report: a box on the results page for each, with its date, machines, own lines and observation table. */
export function TestsEditor({ data, tests, onChange, readOnly, testDate }: { data: ReportView; tests: ReportTest[]; onChange: (t: ReportTest[]) => void; readOnly: boolean; testDate: string }) {
  const { pending, run } = useAct();
  const [sheetPick, setSheetPick] = useState<Record<number, string>>({});
  const set = (i: number, p: Partial<ReportTest>) => onChange(tests.map((t, j) => (j === i ? { ...t, ...p } : t)));
  return (
    <div className="flex flex-col gap-4">
      {tests.map((t, i) => (
        <section key={i} className="min-w-0 rounded-xl border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold">Test {i + 1}</h4>
            {!readOnly ? (
              <Button type="button" variant="ghost" size="sm" className="print:hidden" onClick={() => onChange(tests.filter((_, j) => j !== i))}>
                <Trash2 className="size-4" aria-hidden /> Remove this test
              </Button>
            ) : null}
          </div>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
              <span className="text-muted-foreground">Title of the box (for example the property tested)</span>
              <Input value={t.name} maxLength={LIMIT.short} disabled={readOnly} onChange={(e) => set(i, { name: e.target.value })} />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
              <span className="text-muted-foreground">Date of testing</span>
              <Input type="date" value={t.date ?? ""} disabled={readOnly} onChange={(e) => set(i, { date: e.target.value || null })} />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-sm font-medium sm:col-span-2">
              <span className="text-muted-foreground">Test method (the standard and its year, printed in the last column)</span>
              <Input value={t.method} maxLength={LIMIT.line} disabled={readOnly} onChange={(e) => set(i, { method: e.target.value })} />
            </label>
          </div>
          {!readOnly && data.sheets.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 print:hidden">
              <select className={`${selectCls} max-w-72`} aria-label={`Data sheet for test ${i + 1}`} value={sheetPick[i] ?? t.sheetId ?? ""} onChange={(e) => setSheetPick({ ...sheetPick, [i]: e.target.value })}>
                <option value="">Read the figures from a data sheet…</option>
                {data.sheets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.testName} ({s.template})
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending || !(sheetPick[i] ?? t.sheetId)}
                onClick={() =>
                  run(
                    () => readReportSheetAction(data.id, (sheetPick[i] ?? t.sheetId)!),
                    "The figures are read from the data sheet. If it holds the readings of other samples too, remove their rows, then save.",
                    (reading) => onChange(tests.map((x, j) => (j === i ? { ...reading, name: reading.name || x.name } : x))),
                  )
                }
              >
                Read the figures
              </Button>
            </div>
          ) : null}
          <h5 className="mt-3 mb-1 text-sm font-semibold">Equipment used</h5>
          <EquipmentEditor list={t.equipment} onChange={(l) => set(i, { equipment: l })} facilities={data.facilities} deptCode={data.deptCode} readOnly={readOnly} day={t.date ?? testDate} />
          <h5 className="mt-3 mb-1 text-sm font-semibold">Lines of this test (for example the speed of testing)</h5>
          <div className="flex flex-col gap-2">
            {t.settings.map((p, k) => (
              <div key={k} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-center">
                <Input aria-label={`Line ${k + 1} of test ${i + 1}`} placeholder="For example: Speed of testing" value={p.parameter} maxLength={LIMIT.short} disabled={readOnly} onChange={(e) => set(i, { settings: t.settings.map((x, j) => (j === k ? { ...x, parameter: e.target.value } : x)) })} />
                <Input aria-label={`Value of line ${k + 1} of test ${i + 1}`} placeholder="Value" value={p.value} maxLength={LIMIT.cell} disabled={readOnly} onChange={(e) => set(i, { settings: t.settings.map((x, j) => (j === k ? { ...x, value: e.target.value } : x)) })} />
                {!readOnly ? (
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${k + 1}`} onClick={() => set(i, { settings: t.settings.filter((_, j) => j !== k) })}>
                    <X className="size-4" aria-hidden />
                  </Button>
                ) : null}
              </div>
            ))}
            {!readOnly ? (
              <Button type="button" variant="outline" size="sm" className="self-start print:hidden" onClick={() => t.settings.length < 20 && set(i, { settings: [...t.settings, { parameter: "", value: "" }] })}>
                <Plus className="size-4" aria-hidden /> Add a line
              </Button>
            ) : null}
          </div>
          <h5 className="mt-3 mb-1 text-sm font-semibold">Observation</h5>
          <ObservationEditor table={t.table} onChange={(table) => set(i, { table })} readOnly={readOnly} label={`Test ${i + 1}`} />
        </section>
      ))}
      {!readOnly ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start print:hidden"
          onClick={() => {
            if (tests.length >= MAX_TESTS) return;
            const last = tests.at(-1);
            // A new box starts with the date and machines of the one above it (the tests of a sample are usually done together).
            onChange([...tests, { ...emptyReportTest(), date: last?.date ?? null, equipment: last ? last.equipment.map((e) => ({ ...e })) : [] }]);
          }}
        >
          <Plus className="size-4" aria-hidden /> Add a test
        </Button>
      ) : null}
    </div>
  );
}
