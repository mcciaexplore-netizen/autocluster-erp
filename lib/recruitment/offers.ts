import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { logActivity } from "./activity";
import { db, rowsOf } from "./db";
import { RecError } from "./dal";
import { newToken } from "./forms";
import { orgName, orgProfile } from "./host-adapter";
import { offerAnswered, offerSent } from "./notify";
import { renderOfferLetter } from "./offer-pdf";
import { JOB_TYPE_LABEL, type RecJobType, type RecOfferStatus } from "./rec.manifest";
import { offerLetterKey, readObject, writeObject } from "./storage";
import { getCandidate } from "./candidates";

/**
 * Offers. Made as a draft; "Generate offer letter" renders the PDF into the file storage (<env>/recruitment/offers/<offer id>/offer-letter.pdf); "Send" emails the
 * candidate a link to /offer/<token>, where they can read the letter and accept or decline (no sign-in), and moves them to Offer.
 * Accepting moves them to Hired and tells HR and the department's recruiters; declining tells them too. A sent offer past its expiry
 * date becomes Expired the next time offers are listed.
 */

export type OfferRow = {
  id: string; candidateId: string; candidateName: string; candidateEmail: string; jobId: string; jobTitle: string; departmentId: string; department: string;
  salary: number; joiningDate: string; expiresAt: string; status: RecOfferStatus; notes: string | null; hasLetter: boolean; candidateAddress: string | null;
  sentAt: Date | null; respondedAt: Date | null; createdAt: Date; responseToken: string; jobType: RecJobType;
};

const SELECT = sql`select o.*, c.name as candidate_name, c.email as candidate_email, j.title as job_title, j.job_type, d.name as department
  from rec_offers o join rec_candidates c on c.id = o.candidate_id join rec_jobs j on j.id = o.job_id join rec_departments d on d.id = o.department_id`;

const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const toOffer = (x: Record<string, unknown>): OfferRow => ({
  id: String(x.id), candidateId: String(x.candidate_id), candidateName: String(x.candidate_name), candidateEmail: String(x.candidate_email), jobId: String(x.job_id),
  jobTitle: String(x.job_title), departmentId: String(x.department_id), department: String(x.department), salary: Number(x.salary), joiningDate: day(x.joining_date),
  expiresAt: day(x.expires_at), status: x.status as RecOfferStatus, notes: (x.notes as string) ?? null, hasLetter: !!x.offer_letter_url,
  candidateAddress: (x.candidate_address as string) ?? null, sentAt: x.sent_at ? new Date(x.sent_at as string) : null, respondedAt: x.responded_at ? new Date(x.responded_at as string) : null,
  createdAt: new Date(x.created_at as string), responseToken: String(x.response_token), jobType: x.job_type as RecJobType,
});

async function expireOld(): Promise<void> {
  await db.execute(sql`update rec_offers set status = 'expired', updated_at = now() where status = 'sent' and expires_at < (now() at time zone 'Asia/Kolkata')::date`);
}

export async function listOffers(f: { scope: SQL; status?: string; departmentId?: string; candidateId?: string }): Promise<OfferRow[]> {
  await expireOld();
  const c: SQL[] = [f.scope];
  if (f.status) c.push(sql`o.status = ${f.status}`);
  if (f.departmentId) c.push(sql`o.department_id = ${f.departmentId}`);
  if (f.candidateId) c.push(sql`o.candidate_id = ${f.candidateId}`);
  return rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where ${sql.join(c, sql` and `)} order by o.created_at desc limit 500`)).map(toOffer);
}

export async function getOffer(id: string): Promise<OfferRow | null> {
  const [x] = rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where o.id = ${id}`));
  return x ? toOffer(x) : null;
}

export async function offerByToken(token: string): Promise<OfferRow | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  await expireOld();
  const [x] = rowsOf<Record<string, unknown>>(await db.execute(sql`${SELECT} where o.response_token = ${token}`));
  return x ? toOffer(x) : null;
}

export async function createOffer(v: { candidateId: string; salary: number; joiningDate: string; expiresAt: string; candidateAddress: string | null; notes: string | null }, actor: { id: string; name: string }): Promise<string> {
  const c = await getCandidate(v.candidateId);
  if (!c) throw new RecError("That candidate no longer exists.");
  if (c.status === "rejected" || c.status === "hired") throw new RecError(`${c.name} is ${c.status}.`);
  if (v.expiresAt < new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)) throw new RecError("The expiry date can't be in the past.");
  const [r] = rowsOf<{ id: string }>(await db.execute(sql`
    insert into rec_offers (candidate_id, job_id, department_id, salary, joining_date, expires_at, candidate_address, notes, response_token, created_by)
    values (${c.id}, ${c.jobId}, ${c.departmentId}, ${v.salary}, ${v.joiningDate}, ${v.expiresAt}, ${v.candidateAddress}, ${v.notes}, ${newToken()}, ${actor.id}) returning id`));
  await logActivity({ candidateId: c.id, jobId: c.jobId, departmentId: c.departmentId, actor, kind: "offer", message: `Offer drafted: ₹${v.salary.toLocaleString("en-IN")} per annum, joining ${v.joiningDate}` });
  return r.id;
}

/** Renders the letter into the file storage (replacing an earlier one). */
export async function generateLetter(id: string, actor: { id: string; name: string }): Promise<void> {
  const o = await getOffer(id);
  if (!o) throw new RecError("That offer no longer exists.");
  const pdf = await renderOfferLetter({
    candidate: o.candidateName, address: o.candidateAddress, jobTitle: o.jobTitle, department: o.department, jobType: JOB_TYPE_LABEL[o.jobType], salary: o.salary,
    joiningDate: o.joiningDate, expiresAt: o.expiresAt, notes: o.notes, reference: `REC/${o.id.slice(0, 8).toUpperCase()}`, org: await orgProfile(),
  });
  const key = offerLetterKey(o.id);
  await writeObject(key, new Uint8Array(pdf), "application/pdf");
  await db.execute(sql`update rec_offers set offer_letter_url = ${key}, updated_at = now() where id = ${o.id}`);
  await logActivity({ candidateId: o.candidateId, jobId: o.jobId, departmentId: o.departmentId, actor, kind: "offer", message: "Offer letter generated" });
}

/** The letter's bytes (generated first when there is none yet). */
export async function letterBytes(o: OfferRow, actor: { id: string; name: string } | null): Promise<Uint8Array> {
  if (!o.hasLetter) await generateLetter(o.id, actor ?? { id: "", name: "System" });
  const bytes = await readObject(offerLetterKey(o.id), 20 * 1024 * 1024);
  if (!bytes) throw new RecError("The offer letter is missing. Generate it again.");
  return bytes;
}

/** Emails the offer to the candidate and moves them to Offer. A draft or an already-sent offer (sent again). */
export async function sendOffer(id: string, actor: { id: string; name: string }): Promise<void> {
  const o = await getOffer(id);
  if (!o) throw new RecError("That offer no longer exists.");
  if (o.status !== "draft" && o.status !== "sent") throw new RecError(`This offer is ${o.status}.`);
  if (!o.hasLetter) await generateLetter(o.id, actor);
  await db.execute(sql`update rec_offers set status = 'sent', sent_at = now(), updated_at = now() where id = ${o.id}`);
  await db.execute(sql`update rec_candidates set status = 'offer', status_changed_at = now(), updated_at = now() where id = ${o.candidateId} and status not in ('offer', 'hired')`);
  await logActivity({ candidateId: o.candidateId, jobId: o.jobId, departmentId: o.departmentId, actor, kind: "offer", message: "Offer sent to the candidate" });
  await offerSent({ id: o.candidateId, name: o.candidateName, email: o.candidateEmail, jobId: o.jobId, departmentId: o.departmentId }, { title: o.jobTitle, department: o.department },
    { salary: o.salary.toLocaleString("en-IN"), joining: o.joiningDate, expires: o.expiresAt, token: o.responseToken });
}

/** The candidate's answer from /offer/<token>. One answer only, while the offer is sent and not expired. */
export async function answerOffer(token: string, accept: boolean): Promise<OfferRow> {
  const o = await offerByToken(token);
  if (!o) throw new RecError("This link is not valid.");
  const res = rowsOf<{ id: string }>(await db.execute(sql`update rec_offers set status = ${accept ? "accepted" : "rejected"}, responded_at = now(), updated_at = now()
    where id = ${o.id} and status = 'sent' returning id`));
  if (!res.length) throw new RecError(o.status === "expired" ? `This offer has expired. Please contact ${await orgName()}.` : "You have already answered this offer.");
  if (accept) await db.execute(sql`update rec_candidates set status = 'hired', status_changed_at = now(), updated_at = now() where id = ${o.candidateId}`);
  await logActivity({ candidateId: o.candidateId, jobId: o.jobId, departmentId: o.departmentId, kind: "offer", message: accept ? "The candidate accepted the offer" : "The candidate declined the offer" });
  await offerAnswered({ id: o.candidateId, name: o.candidateName, email: o.candidateEmail, jobId: o.jobId, departmentId: o.departmentId }, { title: o.jobTitle, department: o.department }, accept);
  return { ...o, status: accept ? "accepted" : "rejected" };
}

export async function withdrawOffer(id: string, actor: { id: string; name: string }): Promise<void> {
  const o = await getOffer(id);
  if (!o) throw new RecError("That offer no longer exists.");
  if (o.status === "accepted") throw new RecError("An accepted offer can't be withdrawn here.");
  await db.execute(sql`delete from rec_offers where id = ${o.id} and status in ('draft', 'sent', 'expired', 'rejected')`);
  await logActivity({ candidateId: o.candidateId, jobId: o.jobId, departmentId: o.departmentId, actor, kind: "offer", message: "Offer withdrawn" });
}
