import { OfferAnswer } from "@/components/recruitment/OfferAnswer";
import { rupees } from "@/components/recruitment/ui";
import { orgName } from "@/lib/recruitment/host-adapter";
import { offerByToken } from "@/lib/recruitment/offers";

export const instant = false;
export const metadata = { title: "Your offer · Careers", robots: { index: false } };

/** A candidate's offer, from the link in their email (no sign-in): the letter, and Accept or Decline, once. */
export default async function OfferPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [o, org] = await Promise.all([offerByToken(token), orgName()]);
  if (!o || o.status === "draft") {
    return <div className="glass px-6 py-12 text-center"><h1 className="text-xl font-bold text-ink">This link is not valid</h1><p className="mt-2 text-sm text-muted">Check that you opened the whole link from the email.</p></div>;
  }
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-ink">Offer of employment</h1>
      <div className="glass space-y-2 p-5 text-sm text-ink">
        <p>Dear {o.candidateName},</p>
        <p>We are pleased to offer you the position of <b>{o.jobTitle}</b> in <b>{o.department}</b> at {org}.</p>
        <p>Salary: <b>{rupees(o.salary)} per annum</b> · Joining: <b>{o.joiningDate}</b> · Open until: <b>{o.expiresAt}</b></p>
        <a className="btn btn-ghost btn-sm mt-2" href={`/api/recruitment/offer/${token}/letter`} target="_blank" rel="noopener noreferrer">Read the offer letter (PDF)</a>
      </div>
      <OfferAnswer token={token} org={org} status={o.status} />
    </div>
  );
}
