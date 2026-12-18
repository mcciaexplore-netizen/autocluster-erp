"use client";

import { useState, useTransition } from "react";
import { answerOfferAction } from "@/lib/recruitment/actions/apply";
import type { RecOfferStatus } from "@/lib/recruitment/rec.manifest";

/** Accept or decline an offer, once (the candidate's page). */
export function OfferAnswer({ token, org, status: initial }: { token: string; org: string; status: RecOfferStatus }) {
  const [status, setStatus] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [asking, setAsking] = useState<null | boolean>(null);
  if (status === "accepted") return <p className="alert alert-green" role="status">You accepted this offer. Welcome to {org}! The HR team will contact you about joining.</p>;
  if (status === "rejected") return <p className="alert" role="status">You declined this offer. Thank you for letting us know.</p>;
  if (status === "expired") return <p className="alert alert-red" role="status">This offer has expired. Please contact {org} if you are still interested.</p>;
  const answer = (accept: boolean) => start(async () => {
    setError(null);
    const r = await answerOfferAction(token, accept);
    if (r.ok) setStatus(r.data.status as RecOfferStatus);
    else setError(r.error);
    setAsking(null);
  });
  return (
    <div className="glass space-y-3 p-5">
      {asking === null ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" disabled={pending} onClick={() => setAsking(true)}>Accept the offer</button>
          <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setAsking(false)}>Decline</button>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-ink">{asking ? "Accept this offer? This can't be undone here." : "Decline this offer? This can't be undone here."}</p>
          <div className="flex gap-2">
            <button type="button" className={asking ? "btn btn-primary btn-sm" : "btn btn-danger btn-sm"} disabled={pending} onClick={() => answer(asking)}>{asking ? "Yes, accept" : "Yes, decline"}</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => setAsking(null)}>Back</button>
          </div>
        </div>
      )}
      {error && <p className="alert alert-red" role="alert">{error}</p>}
    </div>
  );
}
