import "server-only";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { logActivity } from "./activity";
import { db, rowsOf } from "./db";
import { orgName } from "./host-adapter";
import { readObject } from "./storage";

/**
 * AI resume screening. When an application arrives (and on "Re-screen"), the candidate's resume is read against the job and Google Gemini
 * returns a score (0-100), a short summary, the top strengths and gaps, and a recommendation (shortlist / review / reject), saved on the
 * candidate.
 *
 *   GEMINI_API_KEY   the API key (server only; sent in the x-goog-api-key header, never in the address). Without it nothing is sent and the
 *                    candidate shows "AI screening is not set up".
 *   REC_AI_MODEL     optional: when set, exactly that model is used. When not set, the models in MODELS are tried in order and the first
 *                    one Google knows (not 404) is used, and remembered for this server instance, so later screenings go straight to it.
 *
 * How the resume is read: a PDF goes to Gemini as the document itself (inline data); a .docx is turned into text first (mammoth); an old
 * binary .doc cannot be read, so the screening uses the application's answers only and says so. The answer is asked for as JSON and
 * checked against the expected shape before it is saved. The score is advice for the recruiter, never a decision: nothing changes the
 * candidate's status by itself.
 */

/** Tried in this order when REC_AI_MODEL is not set. Google retires old models (a 404), so the newer ones at the end are the fallback. */
export const MODELS = ["gemini-2.0-flash", "gemini-1.5-flash-latest", "gemini-1.5-pro", "gemini-pro", "gemini-2.5-flash", "gemini-flash-latest"];
const chosen = globalThis as unknown as { __recGeminiModel?: string };
/** The models to try for this call: REC_AI_MODEL alone, else the one that worked last, then the list. */
const modelsToTry = (): string[] => {
  const pinned = (process.env.REC_AI_MODEL ?? "").trim();
  if (pinned) return [pinned];
  const known = chosen.__recGeminiModel;
  return known ? [known, ...MODELS.filter((m) => m !== known)] : MODELS;
};
const API_KEY = () => (process.env.GEMINI_API_KEY ?? "").trim();
export const aiConfigured = () => !!API_KEY();

const systemPrompt = (org: string) =>
  `You are an expert HR recruiter at ${org}. ` +
  "Evaluate this candidate's resume against the job requirements and return ONLY valid JSON, no other text. " +
  "Judge only job-relevant qualifications and experience; ignore name, gender, age, religion, caste, photo and anything else unrelated to the work.";

/**
 * The answer, read forgivingly: models return the right content in slightly different shapes (a score of "82" or 82.5, "Shortlist",
 * strengths as one string, the object wrapped in another such as { "evaluation": {...} }). Each field is normalised before it is checked.
 */
const list = z.preprocess((v) => (Array.isArray(v) ? v.map(String) : typeof v === "string" && v.trim() ? v.split(/\n|;\s*|\u2022/).map((x) => x.replace(/^[-*\s]+/, "").trim()).filter(Boolean) : []), z.array(z.string()));
const Screening = z.object({
  score: z.preprocess((v) => {
    const n = typeof v === "string" ? Number.parseFloat(v) : Number(v);
    return Number.isFinite(n) ? Math.round(Math.min(100, Math.max(0, n <= 1 && n > 0 && String(v).includes(".") ? n * 100 : n))) : v;
  }, z.number().int().min(0).max(100)),
  summary: z.preprocess((v) => (v == null ? "" : String(v)), z.string()),
  strengths: list,
  gaps: list,
  recommendation: z.preprocess((v) => {
    const t = String(v ?? "").toLowerCase();
    return t.includes("short") || t === "hire" || t === "yes" ? "shortlist" : t.includes("reject") || t === "no" ? "reject" : t.includes("review") || t.includes("maybe") || t.includes("consider") ? "review" : t;
  }, z.enum(["shortlist", "review", "reject"])),
});
export type ScreeningResult = z.infer<typeof Screening>;

/** The screening object inside whatever came back: the object itself, or the first value that looks like one (a wrapper key, an array). */
function findScreening(v: unknown, depth = 0): unknown {
  if (!v || typeof v !== "object" || depth > 3) return v;
  if (Array.isArray(v)) return findScreening(v[0], depth + 1);
  const o = v as Record<string, unknown>;
  if ("score" in o || "recommendation" in o) return o;
  for (const x of Object.values(o)) {
    const hit = findScreening(x, depth + 1);
    if (hit && typeof hit === "object" && ("score" in (hit as object) || "recommendation" in (hit as object))) return hit;
  }
  return v;
}

/** Why an answer could not be used, for the recruiter (the details go to the server log). */
class AnswerError extends Error {}

/** A part of a Gemini request: text, or a file's bytes inline (base64). */
type Part = { text: string } | { inline_data: { mime_type: string; data: string } };

/** A failed Gemini call, with the HTTP status (0 when it never got an answer). */
class GeminiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** generateContent on the first model that exists (see modelsToTry); a 404 moves on to the next. Returns the text. Throws GeminiError. */
async function generate(parts: Part[], system: string): Promise<string> {
  const models = modelsToTry();
  for (let i = 0; i < models.length; i++) {
    try {
      const text = await generateWith(models[i], parts, system);
      chosen.__recGeminiModel = models[i];
      return text;
    } catch (e) {
      if (e instanceof GeminiError && e.status === 404 && i < models.length - 1) {
        console.warn(`[recruitment] Gemini model ${models[i]} not found, trying ${models[i + 1]}`);
        continue;
      }
      if (e instanceof GeminiError && e.status === 404) throw new GeminiError(404, `none of: ${models.join(", ")}`);
      throw e;
    }
  }
  throw new GeminiError(404, "no model");
}

/** One generateContent call on one model. */
async function generateWith(model: string, parts: Part[], system: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(API_KEY())}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts }],
        // Room for the answer: newer models spend part of this on their own reasoning, and a cut-off answer is not valid JSON.
        generationConfig: { responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 8192 },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new GeminiError(0, "network");
  }
  const body = (await res.json().catch(() => null)) as {
    candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
    error?: { message?: string; status?: string };
  } | null;
  if (!res.ok) throw new GeminiError(res.status, body?.error?.message ?? `HTTP ${res.status}`);
  if (body?.promptFeedback?.blockReason) throw new GeminiError(200, `blocked:${body.promptFeedback.blockReason}`);
  const c = body?.candidates?.[0];
  if (c?.finishReason === "SAFETY" || c?.finishReason === "RECITATION" || c?.finishReason === "PROHIBITED_CONTENT") throw new GeminiError(200, `blocked:${c.finishReason}`);
  const text = (c?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
  if (!text) throw new GeminiError(200, c?.finishReason === "MAX_TOKENS" ? "cut_off" : "empty");
  if (c?.finishReason === "MAX_TOKENS") console.warn(`[recruitment] Gemini (${model}) hit the output limit; the answer may be cut off`);
  return text;
}

/**
 * The JSON object in the model's text. Markdown code fences (```json ... ```) anywhere are removed first; if that still is not JSON, the
 * first {...} in the text is tried, then the same with trailing commas removed. Throws AnswerError when nothing parses (logged first).
 */
function parseJson(text: string): unknown {
  const clean = text.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const attempts = [clean];
  const match = clean.match(/\{[\s\S]*\}/);
  if (match) attempts.push(match[0], match[0].replace(/,\s*([}\]])/g, "$1"));
  let last: unknown = null;
  for (const a of attempts) {
    try {
      return JSON.parse(a);
    } catch (e) {
      last = e;
    }
  }
  console.error(`[recruitment] Gemini answer is not JSON (${last instanceof Error ? last.message : "parse error"}). Raw answer (first 1500 characters):\n${text.slice(0, 1500)}`);
  throw new AnswerError(match || clean.startsWith("{") ? "The AI's answer was not complete JSON (it may have been cut off). Try Re-screen." : "The AI answered in text instead of JSON. Try Re-screen.");
}

type Row = {
  id: string; name: string; resume_url: string | null; resume_mime: string | null; resume_name: string | null;
  experience_years: number | null; current_company: string | null; responses: Record<string, { label: string; value: string }> | null;
  job_title: string; job_description: string; job_requirements: string; department: string; job_id: string; department_id: string;
};

const stripHtml = (html: string) => html.replace(/<\/(p|li|h\d|tr|div)>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();

/** The resume as Gemini parts: the PDF itself, the text of a .docx, or nothing (with the reason). */
async function resumeContent(r: Row): Promise<{ blocks: Part[]; text: string | null; note: string | null }> {
  if (!r.resume_url) return { blocks: [], text: null, note: "No resume was uploaded." };
  const bytes = await readObject(r.resume_url);
  if (!bytes) return { blocks: [], text: null, note: "The resume file is missing from storage." };
  const ext = (r.resume_name ?? r.resume_url).split(".").pop()?.toLowerCase();
  if (ext === "pdf" || r.resume_mime === "application/pdf") {
    return { blocks: [{ inline_data: { mime_type: "application/pdf", data: Buffer.from(bytes).toString("base64") } }], text: null, note: null };
  }
  if (ext === "docx") {
    const mammoth = await import("mammoth");
    const { value } = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer });
    const text = stripHtml(value);
    return text ? { blocks: [], text, note: null } : { blocks: [], text: null, note: "The .docx resume has no readable text." };
  }
  return { blocks: [], text: null, note: "The resume is an old .doc file, which cannot be read automatically; only the application's answers were used." };
}

/**
 * Screens one candidate and saves the result. Never throws: a failure is saved as ai_error (shown on the candidate) and logged, and the
 * application itself is never affected.
 */
export async function screenCandidate(candidateId: string, actor?: { id: string; name: string } | null): Promise<{ ok: boolean; error?: string }> {
  const fail = async (error: string) => {
    await db.execute(sql`update rec_candidates set ai_error = ${error}, updated_at = now() where id = ${candidateId}`).catch(() => undefined);
    return { ok: false, error };
  };
  // No key: skip quietly (nothing is sent, nothing throws); the candidate shows that screening is not configured.
  if (!aiConfigured()) return fail("AI screening not configured (GEMINI_API_KEY is not set).");
  try {
    const [r] = rowsOf<Row>(await db.execute(sql`
      select c.id, c.name, c.resume_url, c.resume_mime, c.resume_name, c.experience_years, c.current_company, c.responses, c.job_id, c.department_id,
        j.title as job_title, j.description as job_description, j.requirements as job_requirements, d.name as department
      from rec_candidates c join rec_jobs j on j.id = c.job_id join rec_departments d on d.id = c.department_id where c.id = ${candidateId}`));
    if (!r) return { ok: false, error: "Candidate not found." };
    const resume = await resumeContent(r);
    const answers = Object.values(r.responses ?? {}).filter((a) => a.value).map((a) => `${a.label}: ${a.value}`).join("\n");
    const facts = [
      r.experience_years != null ? `Years of experience (stated): ${r.experience_years}` : null,
      r.current_company ? `Current company (stated): ${r.current_company}` : null,
      answers ? `Application answers:\n${answers}` : null,
      resume.note ? `Note: ${resume.note}` : null,
    ].filter(Boolean).join("\n");
    const prompt =
      `Job Title: ${r.job_title}\nDepartment: ${r.department}\nJob Description: ${r.job_description || "(none given)"}\nRequirements: ${r.job_requirements || "(none given)"}\n\n` +
      `Candidate Resume:\n${resume.blocks.length ? "(the attached PDF)" : (resume.text ?? "(not available)")}\n\n${facts}\n\n` +
      "Return JSON: { score: number (0-100), summary: string (2-3 sentences), strengths: string[] (top 3), gaps: string[] (top 3 gaps or concerns), recommendation: 'shortlist'|'review'|'reject' }\n\n" +
      'Return ONLY raw JSON with no markdown, no code blocks, no backticks, no explanation. Just the JSON object, for example: {"score": 72, "summary": "...", "strengths": ["..."], "gaps": ["..."], "recommendation": "review"}';

    const text = await generate([...resume.blocks, { text: prompt }], systemPrompt(await orgName()));
    const raw = findScreening(parseJson(text));
    const parsed = Screening.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      console.error(`[recruitment] Gemini answer has the wrong shape (${issue?.path.join(".") || "answer"}: ${issue?.message}). Raw answer (first 1500 characters):\n${text.slice(0, 1500)}`);
      return fail(`The AI's answer was missing "${issue?.path.join(".") || "the result"}". Try Re-screen.`);
    }
    const out = parsed.data;
    // Screened without a readable resume: say so in the summary itself, so nobody mistakes it for a resume review.
    const fromFormOnly = !resume.blocks.length && !resume.text;
    const summary = fromFormOnly ? `Screened from form responses only (${r.resume_url ? "the resume could not be read" : "no resume"}). ${out.summary}`.trim() : out.summary;
    const result: ScreeningResult = { ...out, summary, strengths: out.strengths.slice(0, 3), gaps: out.gaps.slice(0, 3) };
    await db.execute(sql`update rec_candidates set ai_score = ${result.score}, ai_summary = ${result.summary}, ai_strengths = ${JSON.stringify(result.strengths)}::jsonb,
      ai_gaps = ${JSON.stringify(result.gaps)}::jsonb, ai_recommendation = ${result.recommendation}, ai_screened_at = now(), ai_error = null, updated_at = now()
      where id = ${candidateId}`);
    await logActivity({ candidateId, jobId: r.job_id, departmentId: r.department_id, actor: actor ?? null, kind: "ai_screened", message: `AI screening: score ${result.score}, recommends ${result.recommendation}` });
    return { ok: true };
  } catch (e) {
    let msg = "AI screening failed. Try Re-screen later.";
    if (e instanceof AnswerError) msg = e.message;
    else if (e instanceof GeminiError) {
      if (e.message.startsWith("blocked:")) msg = "The AI declined to screen this resume.";
      else if (e.message === "empty") msg = "The AI returned no answer. Try Re-screen.";
      else if (e.message === "cut_off") msg = "The AI's answer was cut off before it finished. Try Re-screen.";
      else if (e.status === 400 && /api key/i.test(e.message)) msg = "AI screening could not sign in (check GEMINI_API_KEY).";
      else if (e.status === 401 || e.status === 403) msg = "AI screening could not sign in (check GEMINI_API_KEY).";
      else if (e.status === 404) msg = `No Gemini model was found (tried ${modelsToTry().join(", ")}). Set REC_AI_MODEL to a current Gemini model.`;
      else if (e.status === 429) msg = "AI screening is busy (rate limit or free-tier quota). Try Re-screen in a minute.";
      else if (e.status === 400) msg = "The AI could not read this resume (it may be too large or damaged).";
      else if (e.status === 0) msg = "AI screening could not be reached. Try Re-screen later.";
      else msg = `AI screening failed (${e.status}). Try Re-screen later.`;
    }
    console.error("[recruitment] screening failed:", e instanceof Error ? e.message : "unknown");
    return fail(msg);
  }
}
