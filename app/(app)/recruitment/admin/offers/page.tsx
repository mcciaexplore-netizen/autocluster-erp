import Link from "next/link";
import { OfferButtons } from "@/components/recruitment/CandidateActions";
import { CreateOfferButton } from "@/components/recruitment/ToolbarButtons";
import { OfferBadge, PageTitle, rupees } from "@/components/recruitment/ui";
import { requireRecruiter } from "@/lib/recruitment/dal";
import { listDepartments } from "@/lib/recruitment/departments";
import { listOffers } from "@/lib/recruitment/offers";
import { OFFER_STATUS_LABEL, REC_OFFER_STATUSES } from "@/lib/recruitment/rec.manifest";
import { offersScope } from "@/lib/recruitment/scope";

export const instant = false;
export const metadata = { title: "Offers · Recruitment Admin" };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** Offers in the recruiter's departments: drafts, sent, accepted, declined, expired. Generate the letter, send, withdraw. */
export default async function Offers({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireRecruiter();
  const sp = await searchParams;
  const f = { status: one(sp.status), dept: one(sp.dept) };
  const [rows, departments] = await Promise.all([
    listOffers({ scope: offersScope(user), status: (REC_OFFER_STATUSES as readonly string[]).includes(f.status) ? f.status : undefined, departmentId: /^[0-9a-f-]{36}$/i.test(f.dept) ? f.dept : undefined }),
    listDepartments({ ids: user.departmentIds }),
  ]);
  return (
    <div className="page-enter space-y-5">
      <PageTitle title="Offers" subtitle={`${rows.length} ${rows.length === 1 ? "offer" : "offers"}`} actions={<CreateOfferButton />} />
      <form className="glass flex flex-wrap items-end gap-3 p-4">
        <label><span className="label-xs mb-1 block">Status</span><select className="input" name="status" defaultValue={f.status}><option value="">All</option>{REC_OFFER_STATUSES.map((s) => <option key={s} value={s}>{OFFER_STATUS_LABEL[s]}</option>)}</select></label>
        <label><span className="label-xs mb-1 block">Department</span><select className="input" name="dept" defaultValue={f.dept}><option value="">All</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <button className="btn btn-primary btn-sm">Filter</button>
      </form>
      <div className="table-wrap"><table>
        <thead><tr><th>Candidate</th><th>Job</th><th className="text-right">Salary (per annum)</th><th>Joining</th><th>Expires</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.id} data-offer={o.id}>
              <td><Link href={`/recruitment/admin/candidates/${o.candidateId}`} className="font-semibold hover:text-primary">{o.candidateName}</Link></td>
              <td>{o.jobTitle}<span className="block text-xs text-subtle">{o.department}</span></td>
              <td className="text-right tabular-nums">{rupees(o.salary)}</td>
              <td className="whitespace-nowrap">{o.joiningDate}</td>
              <td className="whitespace-nowrap">{o.expiresAt}</td>
              <td><OfferBadge status={o.status} /></td>
              <td><OfferButtons o={{ id: o.id, status: o.status, hasLetter: o.hasLetter, candidateName: o.candidateName }} /></td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={7} className="text-subtle">No offers match.</td></tr>}
        </tbody>
      </table></div>
    </div>
  );
}
