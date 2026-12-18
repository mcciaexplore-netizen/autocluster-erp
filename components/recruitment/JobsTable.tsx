"use client";

import Link from "next/link";
import { useConfirm } from "@/components/recruitment/host/ConfirmDialog";
import { deleteJobAction, setJobStatusAction } from "@/lib/recruitment/actions/admin";
import type { RecJobStatus, RecJobType } from "@/lib/recruitment/rec.manifest";
import { JobStatusBadge, JobTypeBadge } from "./ui";
import { useAct } from "./use-act";

export type JobRowDTO = { id: string; title: string; department: string; jobType: RecJobType; vacancies: number; applicants: number; status: RecJobStatus };

/** The jobs table: edit, view candidates, open or close, delete (only a job nobody applied to). */
export function JobsTable({ jobs }: { jobs: JobRowDTO[] }) {
  const { pending, act } = useAct();
  const confirm = useConfirm();
  const remove = async (j: JobRowDTO) => {
    if (await confirm({ title: `Delete "${j.title}"?`, message: "Only a job nobody has applied to can be deleted. Close it instead to keep its candidates.", confirmLabel: "Delete", danger: true })) act(() => deleteJobAction(j.id));
  };
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Title</th><th>Department</th><th>Type</th><th className="text-right">Vacancies</th><th className="text-right">Applicants</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
      <tbody>
        {jobs.map((j) => (
          <tr key={j.id} data-job={j.id}>
            <td className="font-semibold"><Link href={`/recruitment/admin/jobs/${j.id}`} className="hover:text-primary">{j.title}</Link></td>
            <td>{j.department}</td>
            <td><JobTypeBadge type={j.jobType} /></td>
            <td className="text-right tabular-nums">{j.vacancies}</td>
            <td className="text-right tabular-nums">{j.applicants}</td>
            <td><JobStatusBadge status={j.status} /></td>
            <td><div className="flex justify-end gap-1.5 whitespace-nowrap">
              <Link className="btn btn-ghost btn-sm" href={`/recruitment/admin/jobs/${j.id}`}>Edit</Link>
              <Link className="btn btn-ghost btn-sm" href={`/recruitment/admin/candidates?job=${j.id}`}>Candidates</Link>
              {j.status === "open"
                ? <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => act(() => setJobStatusAction(j.id, "closed"), { done: "Job closed." })}>Close</button>
                : <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => act(() => setJobStatusAction(j.id, "open"), { done: "Job opened." })}>Open</button>}
              <button type="button" className="btn btn-ghost btn-sm text-brand-red" disabled={pending} onClick={() => remove(j)}>Delete</button>
            </div></td>
          </tr>
        ))}
        {jobs.length === 0 && <tr><td colSpan={7} className="text-subtle">No jobs match.</td></tr>}
      </tbody>
    </table></div>
  );
}
