"use client";

import Link from "next/link";
import { useState } from "react";
import { useConfirm } from "@/components/recruitment/host/ConfirmDialog";
import { setStageAction } from "@/lib/recruitment/actions/admin";
import type { RecStage } from "@/lib/recruitment/rec.manifest";
import { ScoreBadge, StageBadge, dateIST } from "./ui";
import { useAct } from "./use-act";

export type CandidateRowDTO = { id: string; name: string; email: string; jobTitle: string; department: string; createdAt: string; aiScore: number | null; status: RecStage; isInternal: boolean };

/** The candidates table: tick rows, then Shortlist or Reject them together (they are emailed from the templates). */
export function CandidatesView({ rows }: { rows: CandidateRowDTO[] }) {
  const { pending, act } = useAct();
  const confirm = useConfirm();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const all = rows.length > 0 && rows.every((r) => picked.has(r.id));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const bulk = async (stage: "shortlisted" | "rejected") => {
    const ids = [...picked];
    const word = stage === "shortlisted" ? "Shortlist" : "Reject";
    if (!(await confirm({ title: `${word} ${ids.length} candidate${ids.length === 1 ? "" : "s"}?`, message: `Each one is emailed the "${stage === "shortlisted" ? "Shortlisted" : "Rejected"}" message.`, confirmLabel: word, danger: stage === "rejected" }))) return;
    act(() => setStageAction(ids, stage), { after: (r) => { setPicked(new Set()); return r; }, done: `${word === "Shortlist" ? "Shortlisted" : "Rejected"}.` });
  };
  return (
    <div className="space-y-3">
      {picked.size > 0 && (
        <div className="glass flex flex-wrap items-center gap-2 p-3" role="region" aria-label="Selected candidates">
          <span className="text-sm font-semibold text-ink">{picked.size} selected</span>
          <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => bulk("shortlisted")}>Shortlist selected</button>
          <button type="button" className="btn btn-danger btn-sm" disabled={pending} onClick={() => bulk("rejected")}>Reject selected</button>
          <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => setPicked(new Set())}>Clear</button>
        </div>
      )}
      <div className="table-wrap"><table>
        <thead><tr>
          <th className="w-8"><input type="checkbox" aria-label="Select all" checked={all} onChange={() => setPicked(all ? new Set() : new Set(rows.map((r) => r.id)))} /></th>
          <th>Name</th><th>Job</th><th>Applied</th><th>AI score</th><th>Status</th><th className="text-right">Actions</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-candidate={r.id}>
              <td><input type="checkbox" aria-label={`Select ${r.name}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></td>
              <td><Link href={`/recruitment/admin/candidates/${r.id}`} className="font-semibold hover:text-primary">{r.name}</Link>{r.isInternal && <span className="ml-1.5 text-xs text-primary">internal</span>}<span className="block text-xs text-subtle">{r.email}</span></td>
              <td>{r.jobTitle}<span className="block text-xs text-subtle">{r.department}</span></td>
              <td className="whitespace-nowrap text-sm">{dateIST(r.createdAt)}</td>
              <td><ScoreBadge score={r.aiScore} /></td>
              <td><StageBadge stage={r.status} /></td>
              <td className="text-right"><Link href={`/recruitment/admin/candidates/${r.id}`} className="btn btn-ghost btn-sm">Open</Link></td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={7} className="text-subtle">No candidates match.</td></tr>}
        </tbody>
      </table></div>
    </div>
  );
}
