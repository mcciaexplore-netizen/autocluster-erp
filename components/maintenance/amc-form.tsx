"use client";

import { FileText, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { FileDropzone } from "@/components/common/file-dropzone";
import { Field } from "@/components/forms/field";
import { fieldCls, useAct } from "@/components/projects/ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { saveAmcAction } from "@/lib/actions/maintenance-amc";
import { isIsoDate } from "@/lib/maintenance/calibration";
import { LIMIT } from "@/lib/maintenance/limits";
import { AMC_FREQUENCIES, AMC_FREQUENCY_LABEL, type AmcFrequency } from "@/lib/maintenance/states";
import type { AmcFormView, FileRef } from "@/lib/maintenance/views";

/** Add a contract, or change one: the vendor, the period, how often the vendor visits, and the machines it covers. */
export function AmcForm({ data }: { data: AmcFormView }) {
  const router = useRouter();
  const { pending, run } = useAct();
  const a = data.amc;
  const [vendorId, setVendorId] = useState(a?.vendorId ?? "");
  const [contractNo, setContractNo] = useState(a?.contractNo ?? "");
  const [startsOn, setStartsOn] = useState(a?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(a?.endsOn ?? "");
  const [frequency, setFrequency] = useState<AmcFrequency>((a?.frequency as AmcFrequency) ?? "QUARTERLY");
  const [location, setLocation] = useState(a?.location ?? "");
  const [amount, setAmount] = useState(a?.amount ?? "");
  const [notes, setNotes] = useState(a?.notes ?? "");
  const [file, setFile] = useState<FileRef | null>(a?.contract ?? null);
  const [picked, setPicked] = useState<string[]>(a?.machineIds ?? []);
  const [find, setFind] = useState("");
  const [dept, setDept] = useState("");
  const [error, setError] = useState<string | null>(null);

  const depts = useMemo(() => [...new Map(data.machines.map((m) => [m.deptCode, m.deptName])).entries()].sort((x, y) => x[1].localeCompare(y[1])), [data.machines]);
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    return data.machines.filter((m) => (dept ? m.deptCode === dept : true)).filter((m) => (q ? `${m.equipmentId} ${m.name}`.toLowerCase().includes(q) : true));
  }, [data.machines, find, dept]);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  function save() {
    if (!vendorId) return setError("Please choose the vendor.");
    if (!isIsoDate(startsOn) || !isIsoDate(endsOn)) return setError("Please choose the start and end dates of the contract.");
    if (endsOn < startsOn) return setError("The contract cannot end before it starts.");
    if (!picked.length) return setError("Please choose at least one machine the contract covers.");
    setError(null);
    run(
      () => saveAmcAction({ id: a?.id, contractNo: contractNo.trim(), vendorId, startsOn, endsOn, frequency, location: location.trim(), amount: amount.trim(), fileId: file?.id ?? null, notes: notes.trim(), equipmentIds: picked }),
      a ? "Contract saved" : "Contract added",
      (r) => router.push(`/maintenance/amcs/${r.id}`),
    );
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div>
        <Link href={a ? `/maintenance/amcs/${a.id}` : "/maintenance/amcs"} className="text-sm font-medium text-primary underline-offset-2 hover:underline">
          ← {a ? "Back to the contract" : "All contracts"}
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{a ? "Change the contract" : "Add a contract"}</h1>
        <p className="text-muted-foreground">Purchase, Store and Maintenance, and the heads of the departments whose machines it covers, hear about it in the bell before it ends.</p>
      </div>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Vendor" required helper={data.vendors.length ? undefined : "No vendor is in the list yet. Add one in Settings > Projects > Vendors."}>
            {(p) => (
              <select {...p} value={vendorId} onChange={(e) => setVendorId(e.target.value)} className={fieldCls}>
                <option value="">Choose the vendor</option>
                {data.vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Contract number" optional>
            {(p) => <input {...p} value={contractNo} onChange={(e) => setContractNo(e.target.value)} maxLength={LIMIT.id} className={fieldCls} autoComplete="off" />}
          </Field>
          <Field label="Starts on" required>
            {(p) => <input {...p} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={fieldCls} />}
          </Field>
          <Field label="Ends on" required>
            {(p) => <input {...p} type="date" min={startsOn} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className={fieldCls} />}
          </Field>
          <Field label="How often the vendor visits" required>
            {(p) => (
              <select {...p} value={frequency} onChange={(e) => setFrequency(e.target.value as AmcFrequency)} className={fieldCls}>
                {AMC_FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {AMC_FREQUENCY_LABEL[f]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Location" optional helper="Where the machines are, if it matters to the vendor.">
            {(p) => <input {...p} value={location} onChange={(e) => setLocation(e.target.value)} maxLength={LIMIT.short} className={fieldCls} autoComplete="off" />}
          </Field>
          <Field label="Amount (₹)" optional helper="Only if it is known. Nothing is paid from here.">
            {(p) => <input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} maxLength={20} className={fieldCls} autoComplete="off" />}
          </Field>
        </div>

        <fieldset className="rounded-xl border p-3">
          <legend className="px-1 text-base font-medium">
            Machines covered <span className="font-normal text-muted-foreground">({picked.length} chosen)</span>
          </legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="amc-machine-find" className="sr-only">
                Find a machine
              </label>
              <input id="amc-machine-find" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find by ID or name" className={fieldCls} autoComplete="off" />
            </div>
            <div>
              <label htmlFor="amc-machine-dept" className="sr-only">
                Department
              </label>
              <select id="amc-machine-dept" value={dept} onChange={(e) => setDept(e.target.value)} className={fieldCls}>
                <option value="">All departments</option>
                {depts.map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setPicked((p) => [...new Set([...p, ...shown.filter((m) => m.status !== "RETIRED").map((m) => m.id)])])}>
              Choose all shown
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setPicked([])}>
              Clear
            </Button>
          </div>
          {data.machines.length ? (
            <ul className="mt-2 max-h-72 overflow-y-auto rounded-lg border">
              {shown.map((m) => (
                <li key={m.id} className="border-b last:border-b-0">
                  <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2 text-base">
                    <input type="checkbox" checked={picked.includes(m.id)} onChange={() => toggle(m.id)} className="mt-1 size-5 shrink-0 accent-primary" />
                    <span className="min-w-0 wrap-anywhere">
                      <span className="font-medium">{m.equipmentId}</span>, {m.name}
                      <span className="block text-sm text-muted-foreground">
                        {m.deptName}
                        {m.status === "RETIRED" ? " · retired: take it off the contract" : ""}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
              {!shown.length ? <li className="p-3 text-sm text-muted-foreground">No machine matches.</li> : null}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">There is no machine in the register yet.</p>
          )}
        </fieldset>

        <div className="flex flex-col gap-2">
          <span className="text-base font-medium">
            Contract file <span className="font-normal text-muted-foreground">(PDF or picture, optional)</span>
          </span>
          {file ? (
            <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <button type="button" aria-label="Remove the contract file" onClick={() => setFile(null)} className="text-muted-foreground hover:text-foreground">
                <X className="size-4" aria-hidden />
              </button>
            </div>
          ) : null}
          <FileDropzone env={data.uploadEnv} multiple={false} id="amc-contract" onUploaded={(f) => f[0] && setFile({ id: f[0].id, name: f[0].name })} hint="A PDF or a picture of the contract, up to 50 MB." />
        </div>

        <Field label="Notes" optional>
          {(p) => <Textarea {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={LIMIT.text} rows={3} />}
        </Field>

        {error ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button asChild variant="outline">
            <Link href={a ? `/maintenance/amcs/${a.id}` : "/maintenance/amcs"}>Cancel</Link>
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : a ? "Save the contract" : "Add the contract"}
          </Button>
        </div>
      </form>
    </div>
  );
}
