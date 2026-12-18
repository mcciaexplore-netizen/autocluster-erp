"use client";

import { Loader2, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ActiveToggle, StatusPill } from "@/components/payadv/masters/active-toggle";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { saveAuthorityAction, setAuthorityActiveAction } from "@/lib/payadv/actions/staff";
import type { AuthorityRow } from "@/lib/payadv/data/staff";

type FormMode = { type: "create" } | { type: "edit"; authority: AuthorityRow };
const NONE = "__none";

function AuthorityInlineForm({ mode, people, onDone, onCancel }: { mode: FormMode; people: { id: string; name: string }[]; onDone: () => void; onCancel: () => void }) {
  const router = useRouter();
  const isEdit = mode.type === "edit";
  const [name, setName] = useState(isEdit ? mode.authority.name : "");
  const [email, setEmail] = useState((isEdit ? mode.authority.email : "") ?? "");
  const [employeeId, setEmployeeId] = useState((isEdit ? mode.authority.employeeId : "") ?? "");
  const [isExecutive, setIsExecutive] = useState(isEdit ? mode.authority.isExecutive : false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // The linked person may be switched off already: keep them in the list so the choice shows.
  const linked = isEdit && mode.authority.employeeId && !people.some((p) => p.id === mode.authority.employeeId) ? [{ id: mode.authority.employeeId, name: `${mode.authority.employeeName ?? "Staff member"} (not active)` }] : [];

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await saveAuthorityAction(isEdit ? mode.authority.id : null, { name, email, employeeId: employeeId || null, isExecutive });
      if (!r.ok) return void setError(r.message);
      toast.success(isEdit ? "Saved." : `${name.trim()} was added.`);
      router.refresh();
      onDone();
    });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="flex flex-wrap items-end gap-3 rounded-2xl border bg-secondary/40 p-4"
    >
      {isEdit ? (
        <p className="w-full text-xs leading-relaxed text-amber-800">
          Only edit this for spelling/formatting fixes. Renaming will retroactively change the name shown on all past PDFs and recommendation pages for this authority. If someone new has taken over this role, deactivate this record and create a new one instead.
        </p>
      ) : null}
      <div className="flex flex-col gap-1">
        <label htmlFor="authority-name" className="text-xs font-medium text-muted-foreground">
          Name
        </label>
        <Input id="authority-name" required value={name} onChange={(e) => setName(e.target.value)} className="w-56" autoComplete="off" />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="authority-email" className="text-xs font-medium text-muted-foreground">
          E-mail (optional)
        </label>
        <Input id="authority-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-56" autoComplete="off" />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="authority-person" className="text-xs font-medium text-muted-foreground">
          Staff member (optional)
        </label>
        <Select value={employeeId || NONE} onValueChange={(v) => setEmployeeId(v === NONE ? "" : v)}>
          <SelectTrigger id="authority-person" className="h-11 w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Not linked</SelectItem>
            {[...linked, ...people].map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <label className="flex h-11 items-center gap-2 text-sm" title="The original's DG: sees the executive dashboard and cannot reject a request finally.">
        <input type="checkbox" checked={isExecutive} onChange={(e) => setIsExecutive(e.target.checked)} className="size-4" />
        Executive authority
      </label>
      <Button type="submit" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} {isEdit ? "Save Changes" : "Add"}
      </Button>
      <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
        Cancel
      </Button>
      {error ? (
        <p role="alert" className="w-full text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export function AuthoritiesSection({ authorities, people }: { authorities: AuthorityRow[]; people: { id: string; name: string }[] }) {
  const [formMode, setFormMode] = useState<FormMode | null>(null);
  return (
    <div className="flex flex-col gap-4">
      {formMode ? (
        <AuthorityInlineForm key={formMode.type === "edit" ? formMode.authority.id : "new"} mode={formMode} people={people} onDone={() => setFormMode(null)} onCancel={() => setFormMode(null)} />
      ) : (
        <Button type="button" variant="outline" className="w-fit" onClick={() => setFormMode({ type: "create" })}>
          <Plus aria-hidden /> New Authority
        </Button>
      )}
      <div className="overflow-x-auto rounded-2xl border bg-card">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="border-b text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-3 py-3 font-medium">E-mail</th>
              <th className="px-3 py-3 font-medium">Staff member</th>
              <th className="px-3 py-3 font-medium">Status</th>
              <th className="px-3 py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {authorities.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  No recommending authorities yet.
                </td>
              </tr>
            ) : (
              authorities.map((a) => (
                <tr key={a.id} className="hover:bg-secondary/40">
                  <td className="px-4 py-3 font-medium text-primary">
                    {a.name}
                    {a.isExecutive ? <span className="ml-2 rounded-full border border-highlight/50 bg-highlight/15 px-2 py-0.5 text-xs font-medium text-highlight-foreground">Executive</span> : null}
                  </td>
                  <td className="px-3 py-3">{a.email ?? "-"}</td>
                  <td className="px-3 py-3">{a.employeeName ?? "-"}</td>
                  <td className="px-3 py-3">
                    <StatusPill isActive={a.isActive} />
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap">
                    <button type="button" onClick={() => setFormMode({ type: "edit", authority: a })} className="mr-4 font-medium text-primary hover:underline">
                      Edit
                    </button>
                    <ActiveToggle isActive={a.isActive} what="authority" change={(isActive, force) => setAuthorityActiveAction(a.id, isActive, force)} />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
