"use client";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addErpPersonToHrStudioAction } from "@/lib/hr-link/hub-actions";

export interface AddPerson {
  key: string;
  name: string;
  email: string;
  phone: string;
  designation: string;
  joiningDate: string;
  source: "login" | "team";
}

/** One ERP1 person HR Studio does not know yet, with the few things HR Studio needs to add them. Nothing is saved until "Add" is pressed. */
export function HubAddRow({ person, departments, today }: { person: AddPerson; departments: string[]; today: string }) {
  const [designation, setDesignation] = useState(person.designation);
  const [phone, setPhone] = useState(person.phone);
  const [department, setDepartment] = useState("");
  const [joiningDate, setJoiningDate] = useState(person.joiningDate || today);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const done = result?.ok === true;

  const add = () =>
    start(async () => {
      const r = await addErpPersonToHrStudioAction({ name: person.name, email: person.email, phone, designation, department, joiningDate });
      setResult(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
    });

  return (
    <tr className="border-t align-top">
      <td className="px-3 py-2.5">
        <div className="font-medium">{person.name}</div>
        <div className="text-xs text-muted-foreground">{person.email || "no email"} · {person.source === "login" ? "ERP login" : "team member"}</div>
      </td>
      <td className="px-3 py-2.5">
        <Input value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="Designation" aria-label={`Designation for ${person.name}`} disabled={done} className="h-9 min-w-36 text-sm" />
      </td>
      <td className="px-3 py-2.5">
        <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" aria-label={`Phone for ${person.name}`} disabled={done} className="h-9 min-w-32 text-sm" />
      </td>
      <td className="px-3 py-2.5">
        <select value={department} onChange={(e) => setDepartment(e.target.value)} aria-label={`Department for ${person.name}`} disabled={done} className="h-9 min-w-40 rounded-lg border bg-background px-2 text-sm">
          <option value="">Choose…</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </td>
      <td className="px-3 py-2.5">
        <Input type="date" value={joiningDate} onChange={(e) => setJoiningDate(e.target.value)} aria-label={`Joining date for ${person.name}`} disabled={done} className="h-9 text-sm" />
      </td>
      <td className="px-3 py-2.5">
        <Button size="sm" onClick={add} disabled={pending || done || !department}>
          {pending ? "Adding…" : done ? "Added" : "Add to HR Studio"}
        </Button>
        {result ? (
          <p role="status" className={`mt-1.5 max-w-60 text-xs ${result.ok ? "text-emerald-700" : "text-destructive"}`}>
            {result.text}
          </p>
        ) : null}
      </td>
    </tr>
  );
}
