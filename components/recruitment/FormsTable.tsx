"use client";

import Link from "next/link";
import { useConfirm } from "@/components/recruitment/host/ConfirmDialog";
import { deleteFormAction, setFormActiveAction } from "@/lib/recruitment/actions/admin";
import { CopyLink } from "./FormBuilder";
import { Badge } from "./ui";
import { useAct } from "./use-act";

export type FormRowDTO = { id: string; name: string; jobTitle: string | null; submissions: number; url: string; isActive: boolean };

/** Forms: name, job, submissions, public link (copy), status, edit or delete (one with submissions is switched off instead). */
export function FormsTable({ forms }: { forms: FormRowDTO[] }) {
  const { pending, act } = useAct();
  const confirm = useConfirm();
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Name</th><th>Job linked</th><th className="text-right">Submissions</th><th>Public link</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
      <tbody>
        {forms.map((f) => (
          <tr key={f.id} data-form={f.id}>
            <td className="font-semibold"><Link href={`/recruitment/admin/forms/${f.id}`} className="hover:text-primary">{f.name}</Link></td>
            <td>{f.jobTitle ?? <span className="text-subtle">Any open job</span>}</td>
            <td className="text-right tabular-nums">{f.submissions}</td>
            <td><div className="flex items-center gap-2"><a href={f.url} target="_blank" rel="noopener noreferrer" className="max-w-56 truncate font-mono text-xs text-primary underline">{f.url}</a><CopyLink url={f.url} /></div></td>
            <td>{f.isActive ? <Badge tone="green">Open</Badge> : <Badge>Closed</Badge>}</td>
            <td><div className="flex justify-end gap-1.5">
              <Link href={`/recruitment/admin/forms/${f.id}`} className="btn btn-ghost btn-sm">Edit</Link>
              {f.isActive
                ? <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => act(() => setFormActiveAction(f.id, false))}>Close</button>
                : <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => act(() => setFormActiveAction(f.id, true))}>Open</button>}
              <button type="button" className="btn btn-ghost btn-sm text-brand-red" disabled={pending}
                onClick={async () => { if (await confirm({ title: `Delete "${f.name}"?`, message: "A form with submissions is closed instead, so its applications keep their answers.", confirmLabel: "Delete", danger: true })) act(() => deleteFormAction(f.id), { done: "Done." }); }}>Delete</button>
            </div></td>
          </tr>
        ))}
        {forms.length === 0 && <tr><td colSpan={6} className="text-subtle">No forms yet.</td></tr>}
      </tbody>
    </table></div>
  );
}
