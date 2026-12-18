/**
 * Recruitment (ported from the App Hub): the pure logic, with no database and no web server. Validation of every input, the email
 * template filler and layout, the calendar file, the candidates CSV, the stage/status vocabularies (and that they match the database's enums),
 * the file rules (what a resume may be, where it is stored), the tokens, the department filter SQL, and the public openings feed's constants.
 * The database side (access rules, token rules, stages, offers, interviews, the openings feed) is tests/recruitment.db.test.ts.
 */
import { PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import * as S from "@/db/schema-recruitment";
import { DEFAULT_EMAILS, EMAIL_KEYS, fill } from "./settings";
import { renderEmail } from "./email-layout";
import { buildIcs, eventTitle, icsAttachment, type IcsInterview } from "./ics";
import { FEED_CACHE, FEED_CORS, feedErrorHeaders, feedHeaders } from "./public-feed";
import * as M from "./rec.manifest";
import * as V from "./validation";

// The server code imports the database client lazily (nothing connects here); the file store and blob helpers read the environment only.
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => null }));
vi.mock("next/server", () => ({ connection: async () => {}, NextResponse: class {} }));
vi.mock("next/navigation", () => ({ forbidden: () => { throw new Error("forbidden"); }, redirect: () => { throw new Error("redirect"); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));

const UUID = "11111111-1111-4111-8111-111111111111";
const render = (q: ReturnType<typeof sql>) => new PgDialect().sqlToQuery(q);

describe("vocabularies match the database", () => {
  it("every stage, job status, job type, offer status, outcome and meeting type is a value of the matching enum", () => {
    expect([...M.REC_STAGES].sort()).toEqual([...S.recCandidateStatusEnum.enumValues].sort());
    expect([...M.REC_JOB_STATUSES].sort()).toEqual([...S.recJobStatusEnum.enumValues].sort());
    expect([...M.REC_JOB_TYPES].sort()).toEqual([...S.recJobTypeEnum.enumValues].sort());
    expect([...M.REC_OFFER_STATUSES].sort()).toEqual([...S.recOfferStatusEnum.enumValues].sort());
    expect([...M.REC_OUTCOMES].sort()).toEqual([...S.recInterviewOutcomeEnum.enumValues].sort());
    expect([...M.REC_INTERVIEW_STATUSES].sort()).toEqual([...S.recInterviewStatusEnum.enumValues].sort());
  });
  it("every stage, status and field type has a label", () => {
    for (const s of M.REC_STAGES) expect(M.STAGE_LABEL[s], s).toBeTruthy();
    for (const s of M.REC_JOB_STATUSES) expect(M.JOB_STATUS_LABEL[s], s).toBeTruthy();
    for (const s of M.REC_JOB_TYPES) expect(M.JOB_TYPE_LABEL[s], s).toBeTruthy();
    for (const s of M.REC_OFFER_STATUSES) expect(M.OFFER_STATUS_LABEL[s], s).toBeTruthy();
    for (const s of M.REC_INTERVIEW_STATUSES) expect(M.INTERVIEW_STATUS_LABEL[s], s).toBeTruthy();
    for (const s of M.FIELD_TYPES) expect(M.FIELD_TYPE_LABEL[s], s).toBeTruthy();
  });
  it("the pipeline goes new, screening, shortlisted, interview, offer, hired, rejected", () => {
    expect([...M.REC_STAGES]).toEqual(["new", "screening", "shortlisted", "interview", "offer", "hired", "rejected"]);
  });
  it("the AI score colour: green above 70, amber 40 to 70, red below 40, neutral before screening", () => {
    expect(M.scoreTone(null)).toBe("neutral");
    expect(M.scoreTone(undefined)).toBe("neutral");
    expect(M.scoreTone(71)).toBe("green");
    expect(M.scoreTone(70)).toBe("amber");
    expect(M.scoreTone(40)).toBe("amber");
    expect(M.scoreTone(39)).toBe("red");
    expect(M.scoreTone(0)).toBe("red");
  });
  it("the menu: Settings is for HR only, every page is under /recruitment/admin", () => {
    expect(M.REC_NAV.filter((i) => i.globalOnly).map((i) => i.label)).toEqual(["Settings"]);
    for (const i of M.REC_NAV) expect(i.href.startsWith("/recruitment/admin")).toBe(true);
  });
});

describe("validation: jobs", () => {
  const job = { title: " Production Engineer ", departmentId: UUID, jobType: "full_time", vacancies: "2", interviewRounds: "2", roundNames: ["HR Round", "Technical Round"], description: "", requirements: "", status: "open", formId: "" };
  it("accepts a job, trims the title, turns numbers from text into numbers and an empty form into none", () => {
    const v = V.jobInput.parse(job);
    expect(v.title).toBe("Production Engineer");
    expect(v.vacancies).toBe(2);
    expect(v.interviewRounds).toBe(2);
    expect(v.formId).toBeNull();
    expect(v.description).toBe("");
  });
  it("refuses a missing title, no vacancy, too many rounds, an unknown type or status, a department that is not an id", () => {
    expect(V.jobInput.safeParse({ ...job, title: "  " }).success).toBe(false);
    expect(V.jobInput.safeParse({ ...job, vacancies: 0 }).success).toBe(false);
    expect(V.jobInput.safeParse({ ...job, vacancies: 501 }).success).toBe(false);
    expect(V.jobInput.safeParse({ ...job, interviewRounds: 6 }).success).toBe(false);
    expect(V.jobInput.safeParse({ ...job, interviewRounds: 0 }).success).toBe(false);
    expect(V.jobInput.safeParse({ ...job, jobType: "volunteer" }).success).toBe(false);
    expect(V.jobInput.safeParse({ ...job, status: "published" }).success).toBe(false);
    expect(V.jobInput.safeParse({ ...job, departmentId: "x" }).success).toBe(false);
  });
});

describe("validation: departments and forms", () => {
  it("a department needs a name; the head is optional", () => {
    expect(V.departmentInput.parse({ name: " Events ", headUserId: "" })).toEqual({ name: "Events", description: null, headUserId: null });
    expect(V.departmentInput.safeParse({ name: "" }).success).toBe(false);
    expect(V.departmentInput.safeParse({ name: "x".repeat(81) }).success).toBe(false);
  });
  it("a dropdown question needs options; ids are 4 to 40 letters, digits, - or _", () => {
    const base = { id: "q_one", type: "text", label: "Why us?", required: true };
    expect(V.formFieldInput.safeParse(base).success).toBe(true);
    expect(V.formFieldInput.safeParse({ ...base, type: "dropdown" }).success).toBe(false);
    expect(V.formFieldInput.safeParse({ ...base, type: "dropdown", options: ["A", "B"] }).success).toBe(true);
    expect(V.formFieldInput.safeParse({ ...base, id: "ab" }).success).toBe(false);
    expect(V.formFieldInput.safeParse({ ...base, id: "a b c d" }).success).toBe(false);
    expect(V.formFieldInput.safeParse({ ...base, type: "carrier-pigeon" }).success).toBe(false);
  });
  it("a form has at most 40 questions", () => {
    const q = (n: number) => ({ id: `field_${n}`, type: "text", label: `Q${n}`, required: false });
    expect(V.formInput.safeParse({ name: "F", fields: Array.from({ length: 40 }, (_, i) => q(i)), isActive: true }).success).toBe(true);
    expect(V.formInput.safeParse({ name: "F", fields: Array.from({ length: 41 }, (_, i) => q(i)), isActive: true }).success).toBe(false);
  });
});

describe("validation: applications", () => {
  const app = { name: "Asha Rao", email: "  ASHA@Example.COM ", phone: "+91 98765 43210", experienceYears: "3", currentCompany: "", linkedinUrl: "", uploadId: UUID, resumeName: "cv.pdf", answers: {}, jobId: "" };
  it("accepts an application, lower-cases the email and turns empty optional fields into none", () => {
    const v = V.applicationInput.parse(app);
    expect(v.email).toBe("asha@example.com");
    expect(v.experienceYears).toBe(3);
    expect(v.currentCompany).toBeNull();
    expect(v.linkedinUrl).toBeNull();
    expect(v.jobId).toBeNull();
  });
  it("refuses a bad email, a phone with letters, a LinkedIn address that is not a web address, a missing resume id, negative experience", () => {
    expect(V.applicationInput.safeParse({ ...app, email: "not-an-email" }).success).toBe(false);
    expect(V.applicationInput.safeParse({ ...app, phone: "call me" }).success).toBe(false);
    expect(V.applicationInput.safeParse({ ...app, phone: "123" }).success).toBe(false);
    expect(V.applicationInput.safeParse({ ...app, linkedinUrl: "linkedin.com/in/x" }).success).toBe(false);
    expect(V.applicationInput.safeParse({ ...app, linkedinUrl: "https://www.linkedin.com/in/x" }).success).toBe(true);
    expect(V.applicationInput.safeParse({ ...app, uploadId: "x" }).success).toBe(false);
    expect(V.applicationInput.safeParse({ ...app, experienceYears: "-1" }).success).toBe(false);
    expect(V.applicationInput.safeParse({ ...app, name: "" }).success).toBe(false);
  });
});

describe("validation: interviews, feedback, offers, stages", () => {
  const iv = { candidateId: UUID, roundNumber: "1", roundName: "HR Round", scheduledAt: "2026-12-20T10:30", durationMinutes: "60", interviewerId: UUID, meetingType: "in_person", location: "Head office", meetingLink: "", notes: "" };
  it("an in-person interview needs a location, an 'other' online one a link; Google Meet needs neither", () => {
    expect(V.interviewInput.safeParse(iv).success).toBe(true);
    expect(V.interviewInput.safeParse({ ...iv, location: "" }).success).toBe(false);
    expect(V.interviewInput.safeParse({ ...iv, meetingType: "other", location: "", meetingLink: "" }).success).toBe(false);
    expect(V.interviewInput.safeParse({ ...iv, meetingType: "other", location: "", meetingLink: "https://meet.example/abc" }).success).toBe(true);
    expect(V.interviewInput.safeParse({ ...iv, meetingType: "google_meet", location: "", meetingLink: "" }).success).toBe(true);
  });
  it("durations are 30, 45, 60 or 90 minutes; the date and time must be a picker value; a link must be a web address", () => {
    for (const d of [30, 45, 60, 90]) expect(V.interviewInput.safeParse({ ...iv, durationMinutes: d }).success).toBe(true);
    for (const d of [15, 120, 0]) expect(V.interviewInput.safeParse({ ...iv, durationMinutes: d }).success).toBe(false);
    expect(V.interviewInput.safeParse({ ...iv, scheduledAt: "20/12/2026 10:30" }).success).toBe(false);
    expect(V.interviewInput.safeParse({ ...iv, meetingType: "other", location: "", meetingLink: "ftp://x" }).success).toBe(false);
  });
  it("feedback needs text, a rating of 1 to 5 and an outcome; the status defaults to completed", () => {
    expect(V.feedbackInput.parse({ feedback: "Good", rating: "4", outcome: "pass" }).status).toBe("completed");
    expect(V.feedbackInput.safeParse({ feedback: "", rating: 4, outcome: "pass" }).success).toBe(false);
    expect(V.feedbackInput.safeParse({ feedback: "x", rating: 0, outcome: "pass" }).success).toBe(false);
    expect(V.feedbackInput.safeParse({ feedback: "x", rating: 6, outcome: "pass" }).success).toBe(false);
    expect(V.feedbackInput.safeParse({ feedback: "x", rating: 3, outcome: "maybe" }).success).toBe(false);
    expect(V.feedbackInput.parse({ feedback: "x", rating: 3, outcome: "fail", status: "no_show" }).status).toBe("no_show");
  });
  it("an offer needs a positive salary and two dates", () => {
    const o = { candidateId: UUID, salary: "600000", joiningDate: "2027-01-05", expiresAt: "2026-12-30" };
    expect(V.offerInput.parse(o).salary).toBe(600000);
    expect(V.offerInput.safeParse({ ...o, salary: 0 }).success).toBe(false);
    expect(V.offerInput.safeParse({ ...o, salary: -5 }).success).toBe(false);
    expect(V.offerInput.safeParse({ ...o, joiningDate: "5 Jan 2027" }).success).toBe(false);
    expect(V.offerInput.safeParse({ ...o, expiresAt: "" }).success).toBe(false);
  });
  it("a stage is one of the seven", () => {
    for (const s of M.REC_STAGES) expect(V.stageInput.safeParse(s).success).toBe(true);
    expect(V.stageInput.safeParse("onboarding").success).toBe(false);
  });
  it("a picker date and time is read as India time", () => {
    expect(V.istLocal("2026-12-04T10:30")?.toISOString()).toBe("2026-12-04T05:00:00.000Z");
    expect(V.istLocal("2026-12-04 10:30")).toBeNull();
    expect(V.istLocal("2026-13-40T99:99")).toBeNull();
  });
});

describe("email templates", () => {
  it("fill() replaces placeholders and drops a line whose placeholder has no value", () => {
    const t = "Dear {candidate},\nYour interview is on {date}.\nLocation: {location}\nReference: {reference}";
    expect(fill(t, { candidate: "Asha", date: "Mon, 4 Dec", location: null, reference: "REC-1" })).toBe("Dear Asha,\nYour interview is on Mon, 4 Dec.\nReference: REC-1");
    expect(fill("{a}{b}", { a: "x", b: "y" })).toBe("xy");
    expect(fill("{a} and {b}", { a: "x" })).toBe("");
  });
  it("the default templates carry the organisation's name by a placeholder, not a hard-coded name", () => {
    for (const k of EMAIL_KEYS) {
      const t = DEFAULT_EMAILS[k];
      expect(t.subject.length, k).toBeGreaterThan(3);
      expect(t.body.length, k).toBeGreaterThan(20);
      expect(`${t.subject}\n${t.body}`, k).not.toMatch(/mccia|mcciapune|aistudio/i);
    }
    expect(DEFAULT_EMAILS.application_received.body).toContain("{organisation}");
    expect(DEFAULT_EMAILS.offer_sent.body).toContain("[[button]]");
  });
  it("every {placeholder} in the default templates is one the settings page lists", () => {
    const known = new Set(["organisation", "candidate", "job", "department", "date", "reference", "round", "round_number", "round_total", "time", "duration", "interviewer", "location", "link", "salary", "joining", "expires", "reply_to"]);
    for (const k of EMAIL_KEYS) for (const m of `${DEFAULT_EMAILS[k].subject}\n${DEFAULT_EMAILS[k].body}`.matchAll(/\{(\w+)\}/g)) expect(known.has(m[1]), `${k}: {${m[1]}}`).toBe(true);
  });
});

describe("email layout", () => {
  const org = { name: "Example Works", address: "1 High Street\nPune" };
  it("puts the organisation's name on top and its name and address (one line) in the footer, in html and plain text", () => {
    const r = renderEmail("Hello\n\nSecond paragraph", { org });
    expect(r.html).toContain("Example Works");
    expect(r.html).toContain("Example Works · 1 High Street, Pune");
    expect(r.text).toContain("--\nExample Works · 1 High Street, Pune");
    expect(r.html).not.toMatch(/mccia/i);
  });
  it("escapes html, turns web addresses into links, and makes lists from '• ' lines", () => {
    const r = renderEmail("<b>hi</b> see https://example.com/x\n\n• one\n• two", { org });
    expect(r.html).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(r.html).not.toContain("<b>hi</b>");
    expect(r.html).toContain('<a href="https://example.com/x"');
    expect(r.html).toContain("<li>one</li><li>two</li>");
  });
  it("[[button]] becomes a button (and 'label: url' in plain text); a named button that is missing leaves its line out", () => {
    const r = renderEmail("Open it:\n\n[[button]]\n\n[[button:join]]", { org, button: { label: "View the offer", url: "https://x.example/offer/abc" } });
    expect(r.html).toContain("View the offer");
    expect(r.html).toContain('href="https://x.example/offer/abc"');
    expect(r.text).toContain("View the offer: https://x.example/offer/abc");
    const none = renderEmail("[[button:join]]", { org });
    expect(none.html).not.toContain("<a href");
  });
  it("without an organisation name the header says Recruitment and there is no footer", () => {
    const r = renderEmail("Hi", { org: { name: "", address: "" } });
    expect(r.html).toContain("Recruitment");
    expect(r.html).not.toContain("border-top:1px solid #e2e8f0;font-family");
  });
});

describe("the interview calendar file", () => {
  const base: IcsInterview = {
    id: UUID, sequence: 0, start: new Date("2026-12-20T05:00:00Z"), durationMinutes: 60, candidate: { name: "Asha Rao", email: "asha@example.com" }, interviewer: { name: "Ravi", email: "ravi@example.com" },
    job: "Production Engineer", department: "Operations", roundName: "HR Round", roundNumber: 1, roundTotal: 2, meetingType: "in_person", location: "Head office, Room 1", meetingLink: null, organizerEmail: "hr@example.com",
  };
  it("is an invitation: CRLF lines, a stable UID, UTC times, the location, two attendees and a reminder", () => {
    const ics = buildIcs(base);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("METHOD:REQUEST");
    expect(ics).toContain(`UID:${UUID}@recruitment.erp`);
    expect(ics).toContain("DTSTART:20261220T050000Z");
    expect(ics).toContain("DTEND:20261220T060000Z");
    expect(ics).toContain("STATUS:CONFIRMED");
    expect(ics).toContain("LOCATION:Head office\\, Room 1");
    expect(ics.match(/^ATTENDEE;/gm)?.length).toBe(2);
    expect(ics).toContain("BEGIN:VALARM");
    expect(ics).toContain("ORGANIZER;CN=HR:mailto:hr@example.com");
    expect(ics).not.toMatch(/mccia/i);
  });
  it("a cancellation is METHOD:CANCEL with the same UID and a higher sequence, and no reminder", () => {
    const ics = buildIcs({ ...base, cancelled: true, sequence: 2 });
    expect(ics).toContain("METHOD:CANCEL");
    expect(ics).toContain("STATUS:CANCELLED");
    expect(ics).toContain("SEQUENCE:2");
    expect(ics).toContain(`UID:${UUID}@recruitment.erp`);
    expect(ics).not.toContain("VALARM");
  });
  it("an online interview carries the link as its location and URL; a Google event's own UID is used when there is one", () => {
    const ics = buildIcs({ ...base, meetingType: "google_meet", location: null, meetingLink: "https://meet.google.com/abc-defg-hij", uid: "google-event-uid@google.com" });
    expect(ics).toContain("LOCATION:https://meet.google.com/abc-defg-hij");
    expect(ics).toContain("URL:https://meet.google.com/abc-defg-hij");
    expect(ics).toContain("UID:google-event-uid@google.com");
  });
  it("long lines are folded at 75 bytes and the title names candidate and job", () => {
    const ics = buildIcs({ ...base, location: "x".repeat(300) });
    for (const line of ics.split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    expect(eventTitle(base)).toBe("Interview: Asha Rao — Production Engineer");
  });
  it("the attachment is named and typed for the method", () => {
    expect(icsAttachment("x").filename).toBe("interview.ics");
    expect(icsAttachment("x", true).filename).toBe("interview-cancelled.ics");
    expect(icsAttachment("x", true).contentType).toContain("method=CANCEL");
  });
});

describe("the candidates CSV", () => {
  it("has the header, one line per candidate, quotes cells with commas, and defuses cells that look like formulas", async () => {
    const { candidatesCsv } = await import("./candidates");
    const row = {
      id: UUID, name: "=HYPERLINK(\"x\")", email: "a@example.com", phone: "+91 98765 43210", jobId: UUID, jobTitle: "Engineer, Production", departmentId: UUID, department: "Ops", status: "shortlisted" as const,
      aiScore: 82, aiRecommendation: "Strong fit", isInternal: false, createdAt: new Date("2026-12-01T05:00:00Z"), statusChangedAt: new Date("2026-12-02T05:00:00Z"), experienceYears: 3, currentCompany: null,
    };
    const csv = candidatesCsv([row]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("Name,Email,Phone,Job,Department,Applied (IST),AI score,AI recommendation,Status,Experience (years),Current company,Internal");
    expect(lines[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines[1]).toContain('"Engineer, Production"');
    expect(lines[1]).toContain("+91 98765 43210"); // a phone number is not a formula
    expect(lines[1]).toContain(",Shortlisted,");
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});

describe("files and tokens", () => {
  it("a resume is a PDF or Word file; a form's file question also takes images", async () => {
    const st = await import("./storage");
    expect(st.resumeExt("My CV.PDF")).toBe("pdf");
    expect(st.resumeExt("cv.docx")).toBe("docx");
    expect(st.resumeExt("cv.doc")).toBe("doc");
    expect(st.resumeExt("cv.png")).toBeNull();
    expect(st.resumeExt("cv.exe")).toBeNull();
    expect(st.resumeExt("noextension")).toBeNull();
    expect(Object.keys(st.EXTRA_TYPES).sort()).toEqual(["doc", "docx", "jpeg", "jpg", "pdf", "png"]);
    expect(st.MAX_RESUME_BYTES).toBe(10 * 1024 * 1024);
  });
  it("files live under <env>/recruitment/, one folder per candidate, in the private store", async () => {
    const st = await import("./storage");
    expect(st.recFolder()).toMatch(/^(live|preview|local)\/recruitment\/$/);
    expect(st.resumeKey(UUID, "resume.pdf")).toBe(`${st.recFolder()}resumes/${UUID}/resume.pdf`);
    expect(st.offerLetterKey(UUID)).toBe(`${st.recFolder()}offers/${UUID}/offer-letter.pdf`);
  });
  it("a new token is 24 URL-safe characters, and never repeats", async () => {
    const { newToken } = await import("./forms");
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const t = newToken();
      expect(t).toMatch(/^[A-Za-z0-9_-]{24}$/);
      seen.add(t);
    }
    expect(seen.size).toBe(200);
  });
  it("a candidate's reference is REC- and the first 8 characters of the id", async () => {
    const { referenceOf } = await import("./notify");
    expect(referenceOf("abcdef12-0000-4000-8000-000000000000")).toBe("REC-ABCDEF12");
  });
});

describe("department filter SQL", () => {
  it("a global recruiter is not filtered; a manager sees only their departments; one with none sees nothing", async () => {
    const { inDepartments } = await import("./dal");
    const col = sql`j.department_id`;
    const u = { id: UUID, name: "x", email: "x", member: true, recruiter: true } as const;
    expect(render(inDepartments({ ...u, global: true, departmentIds: [] }, col)).sql.trim()).toBe("true");
    expect(render(inDepartments({ ...u, global: false, departmentIds: [] }, col)).sql.trim()).toBe("false");
    const q = render(inDepartments({ ...u, global: false, departmentIds: [UUID, "22222222-2222-4222-8222-222222222222"] }, col));
    expect(q.sql).toContain("j.department_id in (");
    expect(q.params).toEqual([UUID, "22222222-2222-4222-8222-222222222222"]);
  });
});

describe("the public openings feed's constants", () => {
  it("any website may read it (CORS), nothing can be written, and answers are cached for a minute", () => {
    expect(FEED_CORS["Access-Control-Allow-Origin"]).toBe("*");
    expect(FEED_CORS["Access-Control-Allow-Methods"]).toBe("GET, OPTIONS");
    expect(FEED_CACHE).toBe("public, s-maxage=60, stale-while-revalidate=300");
    expect(feedHeaders()["Cache-Control"]).toBe(FEED_CACHE);
    expect((feedHeaders({ "X-A": "b" }) as Record<string, string>)["X-A"]).toBe("b");
    expect(feedErrorHeaders["Cache-Control"]).toBe("no-store");
  });
});
