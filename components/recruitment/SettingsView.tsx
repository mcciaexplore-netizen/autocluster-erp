"use client";

import { useState } from "react";
import { useConfirm } from "@/components/recruitment/host/ConfirmDialog";
import { addRecruiterAction, deleteDepartmentAction, removeRecruiterAction, saveDepartmentAction, saveEmailTemplatesAction, saveRoundNamesAction, setDepartmentActiveAction } from "@/lib/recruitment/actions/admin";
import { PersonPicker } from "./Dialogs";
import { Badge } from "./ui";
import { useAct } from "./use-act";

type Dept = { id: string; name: string; description: string | null; headUserId: string | null; headName: string | null; isActive: boolean };
type Recruiter = { id: string; userId: string; name: string; email: string; departmentId: string; departmentName: string };
type Person = { id: string; name: string; email: string };
type Email = { key: string; label: string; subject: string; body: string };

const label = (t: string) => <span className="label-xs mb-1 block">{t}</span>;

function DepartmentRow({ d }: { d: Dept }) {
  const { pending, act } = useAct();
  const confirm = useConfirm();
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(d.name);
  const [description, setDescription] = useState(d.description ?? "");
  const [head, setHead] = useState<Person | null>(d.headUserId ? { id: d.headUserId, name: d.headName ?? "Head", email: "" } : null);
  if (!edit) {
    return (
      <tr>
        <td className="font-semibold">{d.name}<span className="block text-xs font-normal text-subtle">{d.description}</span></td>
        <td>{d.headName ?? <span className="text-subtle">–</span>}</td>
        <td>{d.isActive ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}</td>
        <td><div className="flex justify-end gap-1.5">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdit(true)}>Edit</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => act(() => setDepartmentActiveAction(d.id, !d.isActive))}>{d.isActive ? "Deactivate" : "Reactivate"}</button>
          <button type="button" className="btn btn-ghost btn-sm text-brand-red" disabled={pending}
            onClick={async () => { if (await confirm({ title: `Delete ${d.name}?`, message: "Its managers lose access. A department that has jobs is deactivated instead, so its records stay.", confirmLabel: "Delete", danger: true })) act(() => deleteDepartmentAction(d.id), { done: "Done." }); }}>Delete</button>
        </div></td>
      </tr>
    );
  }
  return (
    <tr>
      <td colSpan={4}>
        <form className="grid gap-2 sm:grid-cols-[1fr_1.4fr_1.2fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); act(() => saveDepartmentAction(d.id, { name, description, headUserId: head?.id ?? "" }), { after: () => setEdit(false) }); }}>
          <label>{label("Name")}<input className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>{label("Description")}<input className="input" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
          <div>{label("Head of department")}<PersonPicker label="Head of department" value={head} onPick={setHead} /></div>
          <div className="flex gap-1.5"><button className="btn btn-primary btn-sm" disabled={pending || !name.trim()}>Save</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdit(false)}>Cancel</button></div>
        </form>
      </td>
    </tr>
  );
}

function Departments({ departments }: { departments: Dept[] }) {
  const { pending, act } = useAct();
  const [name, setName] = useState("");
  return (
    <section className="space-y-3">
      <div className="table-wrap"><table>
        <thead><tr><th>Department</th><th>Head</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
        <tbody>{departments.map((d) => <DepartmentRow key={d.id} d={d} />)}</tbody>
      </table></div>
      <form className="glass flex flex-wrap items-end gap-2 p-4" onSubmit={(e) => { e.preventDefault(); act(() => saveDepartmentAction(null, { name }), { after: () => setName("") }); }}>
        <label className="min-w-56 flex-1">{label("Add a department")}<input className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Events" /></label>
        <button className="btn btn-primary btn-sm" disabled={pending || !name.trim()}>Add department</button>
      </form>
    </section>
  );
}

function Recruiters({ recruiters, departments }: { recruiters: Recruiter[]; departments: Dept[] }) {
  const { pending, act } = useAct();
  const confirm = useConfirm();
  const active = departments.filter((d) => d.isActive);
  const [who, setWho] = useState<Person | null>(null);
  const [dept, setDept] = useState(active[0]?.id ?? "");
  return (
    <section className="space-y-3">
      <p className="text-sm text-muted">A <b>department manager</b> opens Recruitment and sees only their department&apos;s jobs, candidates, interviews and offers (not Settings). Someone can manage more than one department. Anyone whose role has &quot;Run Recruitment as HR&quot; (and the ERP Admin) sees every department without being listed. A manager&apos;s role also needs &quot;Use Recruitment&quot; (Settings &gt; Roles) to open it. Nobody else has Recruitment.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Manager</th><th>Department</th><th className="text-right" /></tr></thead>
        <tbody>
          {recruiters.map((r) => (
            <tr key={r.id}>
              <td className="font-semibold">{r.name}<span className="block text-xs font-normal text-subtle">{r.email}</span></td>
              <td><Badge tone="blue">{r.departmentName}</Badge></td>
              <td className="text-right"><button type="button" className="btn btn-ghost btn-sm text-brand-red" disabled={pending}
                onClick={async () => { if (await confirm({ title: `Remove ${r.name}'s access?`, message: `They will no longer see ${r.departmentName} in Recruitment.`, confirmLabel: "Remove", danger: true })) act(() => removeRecruiterAction(r.id)); }}>Remove access</button></td>
            </tr>
          ))}
          {recruiters.length === 0 && <tr><td colSpan={3} className="text-subtle">Nobody yet.</td></tr>}
        </tbody>
      </table></div>
      <form className="glass grid gap-3 p-4 sm:grid-cols-[1.4fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); if (who && dept) act(() => addRecruiterAction(who.id, dept), { after: () => setWho(null) }); }}>
        <div>{label("ERP user")}<PersonPicker label="ERP user" value={who} onPick={setWho} /></div>
        <label>{label("Manages")}
          <select className="input" value={dept} onChange={(e) => setDept(e.target.value)}>
            {active.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></label>
        <button className="btn btn-primary btn-sm" disabled={pending || !who || !dept}>Add manager</button>
      </form>
    </section>
  );
}

function Rounds({ initial }: { initial: string[] }) {
  const { pending, act } = useAct();
  const [text, setText] = useState(initial.join("\n"));
  return (
    <form className="glass space-y-3 p-4" onSubmit={(e) => { e.preventDefault(); act(() => saveRoundNamesAction(text.split("\n"))); }}>
      <label className="block">{label("Round names, one per line (offered when creating a job and scheduling)")}<textarea className="input min-h-40" value={text} onChange={(e) => setText(e.target.value)} /></label>
      <button className="btn btn-primary btn-sm" disabled={pending}>Save</button>
    </form>
  );
}

function Emails({ initial }: { initial: Email[] }) {
  const { pending, act } = useAct();
  const [list, setList] = useState(initial);
  const set = (k: string, p: Partial<Email>) => setList((l) => l.map((x) => (x.key === k ? { ...x, ...p } : x)));
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act(() => saveEmailTemplatesAction(Object.fromEntries(list.map((x) => [x.key, { subject: x.subject, body: x.body }])))); }}>
      <p className="text-sm text-muted">
        The emails candidates get, sent in the organisation&apos;s layout (its name and address from Settings &gt; Organisation profile); candidates&apos; replies go to the reply-to address (REC_MAIL_REPLY_TO, else the organisation&apos;s email). Placeholders: {"{organisation} {candidate} {job} {department} {date} {reference} {round} {round_number} {round_total} {time} {duration} {interviewer} {location} {link} {salary} {joining} {expires} {reply_to} (the reply-to address)"}.
        A line with a placeholder that has nothing to fill is left out. Lines starting with &quot;• &quot; become a list; a line with just [[button]] becomes the offer button.
      </p>
      {list.map((x) => (
        <fieldset key={x.key} className="glass space-y-2 p-4">
          <legend className="px-1 text-sm font-bold text-ink">{x.label}</legend>
          <label className="block">{label("Subject")}<input className="input" maxLength={200} value={x.subject} onChange={(e) => set(x.key, { subject: e.target.value })} /></label>
          <label className="block">{label("Body")}<textarea className="input min-h-36" maxLength={5000} value={x.body} onChange={(e) => set(x.key, { body: e.target.value })} /></label>
        </fieldset>
      ))}
      <button className="btn btn-primary btn-sm" disabled={pending}>Save email templates</button>
    </form>
  );
}

const TABS = [
  { key: "departments", label: "Departments" },
  { key: "admins", label: "Department Managers" },
  { key: "rounds", label: "Interview Templates" },
  { key: "emails", label: "Email Templates" },
] as const;

/** Recruitment → Settings (HR Admin): departments, department managers, round names, candidate emails. */
export function SettingsView({ departments, recruiters, rounds, emails }: { departments: Dept[]; recruiters: Recruiter[]; rounds: string[]; emails: Email[] }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("departments");
  return (
    <div className="space-y-4">
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === t.key ? "border-primary text-primary" : "border-transparent text-muted hover:text-ink"}`}>{t.label}</button>
        ))}
      </div>
      {tab === "departments" && <Departments departments={departments} />}
      {tab === "admins" && <Recruiters recruiters={recruiters} departments={departments} />}
      {tab === "rounds" && <Rounds initial={rounds} />}
      {tab === "emails" && <Emails initial={emails} />}
    </div>
  );
}
