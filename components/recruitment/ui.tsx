import type { ReactNode } from "react";
import { JOB_STATUS_LABEL, JOB_TYPE_LABEL, OFFER_STATUS_LABEL, STAGE_LABEL, scoreTone, type RecJobStatus, type RecJobType, type RecOfferStatus, type RecStage } from "@/lib/recruitment/rec.manifest";

/** Recruitment's small shared pieces, on the hub's tokens (components/recruitment/recruitment-theme.css; dark mode is not ported). */

export type Tone = "neutral" | "blue" | "green" | "amber" | "red" | "purple";
const TONES: Record<Tone, string> = {
  neutral: "bg-alt text-muted border-line",
  blue: "bg-blue-tint text-primary border-blue-tint-line",
  green: "bg-green-tint text-brand-green-text border-green-tint-line",
  amber: "bg-[rgba(217,119,6,0.12)] text-[#b45309] border-[rgba(217,119,6,0.25)]",
  red: "bg-red-tint text-brand-red border-red-tint-line",
  purple: "bg-purple-tint text-brand-purple border-purple-tint-line",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${TONES[tone]}`}>{children}</span>;
}

const STAGE_TONE: Record<RecStage, Tone> = { new: "blue", screening: "purple", shortlisted: "amber", interview: "blue", offer: "purple", hired: "green", rejected: "red" };
export const StageBadge = ({ stage }: { stage: RecStage }) => <Badge tone={STAGE_TONE[stage]}>{STAGE_LABEL[stage]}</Badge>;

const JOB_TONE: Record<RecJobStatus, Tone> = { draft: "neutral", open: "green", on_hold: "amber", closed: "red" };
export const JobStatusBadge = ({ status }: { status: RecJobStatus }) => <Badge tone={JOB_TONE[status]}>{JOB_STATUS_LABEL[status]}</Badge>;
export const JobTypeBadge = ({ type }: { type: RecJobType }) => <Badge tone="blue">{JOB_TYPE_LABEL[type]}</Badge>;

const OFFER_TONE: Record<RecOfferStatus, Tone> = { draft: "neutral", sent: "blue", accepted: "green", rejected: "red", expired: "amber" };
export const OfferBadge = ({ status }: { status: RecOfferStatus }) => <Badge tone={OFFER_TONE[status]}>{OFFER_STATUS_LABEL[status]}</Badge>;

/** The AI score: green above 70, yellow 40 to 70, red below 40; a dash before screening. */
export function ScoreBadge({ score }: { score: number | null }) {
  if (score == null) return <span className="text-xs text-subtle" title="Not screened yet">–</span>;
  return <Badge tone={scoreTone(score)}>{score}</Badge>;
}

export function PageTitle({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-ink">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="glass p-8 text-center text-sm text-subtle">{children}</p>;

export const dateIST = (d: Date | string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
export const dateTimeIST = (d: Date | string) => new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const daysSince = (d: Date | string, now = Date.now()) => Math.max(0, Math.floor((now - new Date(d).getTime()) / 86_400_000));

/** How an interview happens: Google Meet or another link (green, online) or in person (blue), and for online ones a Join link. */
export function MeetingBadge({ type, joinLink, location, compact = false }: { type: "google_meet" | "other" | "in_person"; joinLink: string | null; location: string | null; compact?: boolean }) {
  const online = type !== "in_person";
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone={online ? "green" : "blue"}>{type === "google_meet" ? "Google Meet" : online ? "Online" : "In person"}</Badge>
      {online && joinLink && (
        <a href={joinLink} target="_blank" rel="noopener noreferrer" className={compact ? "text-xs font-semibold text-primary underline" : "btn btn-primary btn-sm"} title={joinLink}>
          {compact ? "Join ↗" : "Join Meeting"}
        </a>
      )}
      {!online && location && !compact && <span className="text-xs text-muted">{location}</span>}
    </span>
  );
}
