/**
 * The approval table (Foundation): for each action that needs an approval, who asks for it, who gives the first approval and who gives
 * the final one. ACDRI's table has 23 actions; they are the starting rows and Settings > Organisation edits who approves each.
 * A reason is always asked for, on every row (lib/reason.ts).
 *
 * Who is written as a short "token" so it can be stored, edited and checked:
 *   level:4            anyone holding authority level 4 (HOD)         -- approvers and requesters
 *   dept_head          the head of the department the request is for   -- approvers ("Resp. HOD", "HR and Admin head")
 *   dept_assistant     an Assistant Manager of that department          -- approvers
 *   head_of:RPT        the head of one named department                 -- approvers
 *   agm, md            the people assigned as AGM or MD in Settings     -- approvers
 *   hr_admin_head      the person assigned as "HR & Admin head" in Settings > Organisation (one person, not a name in the code) -- approvers
 *   dept:SKILL         anyone in that department                        -- requesters
 *   website            the public website                                -- requesters
 *   level:10+level:11  BOTH of these, two different people              -- approvers ("Admin and Accounts")
 * Several tokens in one cell mean "any one of these" (ACDRI's "AGM/MD"); a token with "+" is one choice that needs all its parts, so
 * "agm" and "level:10+level:11" together read "the AGM alone, or Admin and Accounts both". Admin alone is never enough.
 *
 * Plain data and plain functions: safe in the browser, the server and the tests.
 */
import { AUTHORITY_LEVELS, isLevelNo, levelName } from "./authority-levels";

export type Token = string;

export interface ApprovalRuleSeed {
  /** Stable name other modules use to ask "who approves this?". Never shown. */
  key: string;
  no: number;
  /** The action, in plain words. */
  action: string;
  requestedBy: Token[];
  first: Token[];
  final: Token[];
  note: string;
}

const r = (no: number, key: string, action: string, requestedBy: Token[], first: Token[], final: Token[], note = ""): ApprovalRuleSeed => ({ key, no, action, requestedBy, first, final, note });

/**
 * The three rows that use the "HR & Admin head" role (Issue #31, decision 7): 18 final, 20 first and 21 first. The foundation SQL file, already
 * applied on the databases, has them as "dept_head" (the head of the asking department); db/manual/2026-12-org-hr-admin-head.sql moves the rows
 * nobody has edited. Settings > Organisation changes any of them by hand too.
 */
export const HR_ADMIN_HEAD_ROWS: { key: string; step: "first" | "final" }[] = [
  { key: "training_program", step: "final" },
  { key: "incubation_extension", step: "first" },
  { key: "rent_electricity_rate", step: "first" },
];

/**
 * Rows whose "asked by" cell was changed after the foundation SQL ran (Pratik's answer 1 for Module 7: Levels 3 and 11 can ask to cancel an
 * invoice too, not only Level 4). The foundation file that is already applied still has `applied`;
 * db/manual/2026-12-invoicing-answers.sql moves the row where nobody has edited it since.
 */
export const REQUESTER_ROWS: { key: string; applied: Token[]; appliedFirst?: Token[] }[] = [
  // `appliedFirst`: the first-approval cell the foundation file has, where a later file changed it too (Pratham's item 16, db/manual/2026-12-invoice-cancel-steps.sql).
  { key: "invoice_or_order_cancel", applied: ["level:4"], appliedFirst: ["level:11"] },
];

/**
 * Final approvers a row can never lose (Issue #102): the MD always gives the final approval of a special discount. Settings > Organisation
 * may add people to that cell, never take the MD out; the check is in `saveApprovalRule` and again when an approval is raised, so a row
 * that was already saved without the MD still asks the MD.
 */
export const FIXED_FINAL_APPROVERS: Readonly<Record<string, { tokens: Token[]; message: string }>> = {
  quote_special_rate: { tokens: ["md"], message: "The MD always approves a special discount. You can add people, but not remove the MD." },
};

export const fixedFinalTokens = (key: string): Token[] => FIXED_FINAL_APPROVERS[key]?.tokens ?? [];

/** The plain sentence when a final-approval cell would lose a fixed approver; null when it is fine. */
export function fixedFinalProblem(key: string, final: readonly Token[]): string | null {
  const fixed = FIXED_FINAL_APPROVERS[key];
  return fixed && !fixed.tokens.every((t) => final.includes(t)) ? fixed.message : null;
}

/** The final approvers with the fixed ones put back where they are missing. */
export const withFixedFinal = (key: string, final: readonly Token[]): Token[] => [...final, ...fixedFinalTokens(key).filter((t) => !final.includes(t))];

/** The 23 actions of ACDRI's approval table, as the starting rows. */
export const APPROVAL_RULES: ApprovalRuleSeed[] = [
  r(1, "quote_special_rate", "Special rate or rate deviation in a quotation", ["level:4"], ["agm"], ["md"], "A special discount needs the MD's approval. Other discounts are tick boxes with no approval."),
  r(2, "quote_revision", "Quotation revision or amendment", ["level:2"], ["dept_head"], ["agm", "md"], "Only when rates are below the approved rates or the payment terms change."),
  r(3, "quote_supplementary", "Supplementary quotation", ["level:2"], ["dept_head"], ["agm", "md"], "Same condition as a quotation revision."),
  r(4, "project_cancel", "Project cancellation", ["level:4"], ["agm"], ["md"]),
  r(5, "invoice_or_order_cancel", "Invoice or sales order cancellation", ["level:3", "level:11"], ["dept_head+level:11"], ["agm", "md"]),
  r(6, "planning_change", "Planning change (priority, schedule)", ["level:6"], ["dept_head"], ["agm"]),
  r(7, "backdated_change", "Change after a test has started, or a backdated change", ["level:6"], ["dept_head"], ["agm"]),
  r(8, "test_report_edit", "Test report edit", ["level:6"], ["dept_head"], ["agm"]),
  r(9, "final_report_review", "Final report review", ["level:6"], ["dept_assistant"], ["dept_head"]),
  r(10, "stock_adjustment", "Stock adjustment", ["level:8"], ["dept_head"], ["agm"], "The first approval is the head of the department the stock belongs to."),
  r(11, "emergency_goods_receipt", "Emergency goods receipt", ["level:8", "level:9"], ["dept_head"], ["level:11", "agm"], "Up to the emergency goods receipt limit (a setting on this page). Final approval: Accounts or the AGM."),
  r(12, "purchase_request", "Purchase request", ["level:4"], ["level:11"], ["agm"]),
  r(13, "pcs", "PCS (vendor price comparison sheet)", ["level:9"], ["dept_head"], ["agm"]),
  r(14, "po_and_spend_plan", "Purchase order to a vendor and expenditure planning", ["level:9"], ["dept_head", "level:11"], ["agm"], "First approval: the HOD or Accounts."),
  r(15, "po_amendment", "PO amendment", ["level:4"], ["level:11"], ["agm"]),
  r(16, "vendor_registration", "New vendor registration and the services they may provide", ["level:9"], ["agm"], ["level:11"]),
  r(17, "rate_contract", "Rate contract (customer or vendor)", ["level:4", "level:9"], ["agm", "level:10+level:11"], ["md"], "First approval: the AGM alone, or Admin and Accounts both. Admin alone cannot approve."),
  r(18, "training_program", "Training program", ["dept:SKILL"], ["level:11"], ["hr_admin_head"], "Skill Development informs Admin. Final approval: the HR and Admin head."),
  r(19, "industrial_visit", "Industrial visit", ["dept:SKILL"], ["level:10"], ["agm"]),
  r(20, "incubation_extension", "Incubation tenure extension", ["dept:INC"], ["hr_admin_head"], ["md"], "First approval: the HR and Admin head."),
  r(21, "rent_electricity_rate", "Rent or electricity rate change", ["level:10"], ["hr_admin_head"], ["md"], "First approval: the HR and Admin head."),
  r(22, "hall_booking", "Hall booking", ["website", "level:10"], ["level:10"], ["level:10"], "Paid website bookings confirm by themselves; pay-later and back-office bookings need Admin (Venues keeps its own approval screen)."),
  r(23, "suspicious_party_escalation", "Escalation of a suspicious customer or vendor", ["level:4"], ["agm"], ["md"]),
];

// ---- Tokens ----------------------------------------------------------------------------------------

export type ParsedToken =
  | { kind: "level"; n: number }
  | { kind: "dept_head" }
  | { kind: "dept_assistant" }
  | { kind: "head_of"; code: string }
  | { kind: "agm" }
  | { kind: "md" }
  /** The one person given the "HR & Admin head" role in Settings > Organisation. */
  | { kind: "hr_admin_head" }
  | { kind: "dept"; code: string }
  | { kind: "website" }
  /** "level:10+level:11": all of these, given by different people. Approvers only. */
  | { kind: "all"; tokens: string[] };

/** The most parts one "both" choice can have. */
export const MAX_ALL_PARTS = 4;

const CODE = /^[A-Z][A-Z0-9]{1,9}$/;

export function parseToken(t: string): ParsedToken | null {
  if (t.includes("+")) {
    const parts = t.split("+");
    const single = parts.map(parseSingle);
    const ok = parts.length >= 2 && parts.length <= MAX_ALL_PARTS && new Set(parts).size === parts.length && single.every((p) => !!p && APPROVER_KINDS.has(p.kind));
    return ok ? { kind: "all", tokens: parts } : null;
  }
  return parseSingle(t);
}

function parseSingle(t: string): ParsedToken | null {
  if (t === "dept_head" || t === "dept_assistant" || t === "agm" || t === "md" || t === "hr_admin_head" || t === "website") return { kind: t };
  const m = /^(level|head_of|dept):(.+)$/.exec(t);
  if (!m) return null;
  if (m[1] === "level") return /^\d{1,2}$/.test(m[2]) && isLevelNo(Number(m[2])) ? { kind: "level", n: Number(m[2]) } : null;
  return CODE.test(m[2]) ? { kind: m[1] === "head_of" ? "head_of" : "dept", code: m[2] } : null;
}

const APPROVER_KINDS = new Set(["level", "dept_head", "dept_assistant", "head_of", "agm", "md", "hr_admin_head", "all"]);
const REQUESTER_KINDS = new Set(["level", "dept", "website"]);
export const isApproverToken = (t: string): boolean => {
  const p = parseToken(t);
  return !!p && APPROVER_KINDS.has(p.kind);
};
export const isRequesterToken = (t: string): boolean => {
  const p = parseToken(t);
  return !!p && REQUESTER_KINDS.has(p.kind);
};

/** What staff read: "Level 4: HOD", "Head of the department", "AGM", "Anyone in Skill Development". */
export function tokenLabel(t: string, deptName: (code: string) => string = (c) => c): string {
  const p = parseToken(t);
  if (!p) return t;
  switch (p.kind) {
    case "level": return `Level ${p.n}: ${levelName(p.n)}`;
    case "dept_head": return "Head of the department";
    case "dept_assistant": return "Assistant Manager of the department";
    case "head_of": return `Head of ${deptName(p.code)}`;
    case "agm": return "AGM";
    case "md": return "MD";
    case "hr_admin_head": return "HR & Admin head";
    case "dept": return `Anyone in ${deptName(p.code)}`;
    case "website": return "The website";
    case "all": return `both ${p.tokens.map((x) => tokenLabel(x, deptName)).join(" and ")}`;
  }
}

/** The one way to write a "both" choice: its parts in a fixed order, so "b+a" and "a+b" are the same choice. */
export const bothToken = (parts: readonly string[]): Token => [...parts].sort().join("+");

/** A cell's tokens, cleaned: only valid ones, no repeats, in the given order ("both" choices written in their one way). */
export function cleanTokens(list: readonly unknown[], valid: (t: string) => boolean): Token[] {
  const tidy = (x: string) => (x.includes("+") ? bothToken(x.split("+")) : x);
  return [...new Set(list.filter((x): x is string => typeof x === "string").map((x) => tidy(x.trim())).filter(valid))];
}

// ---- Who is who, and who approves ------------------------------------------------------------------------

/** The people behind the tokens, read from the database (lib/org/data.ts) or built by hand in tests. */
export interface Directory {
  /** authority level -> people holding it */
  levelHolders: ReadonlyMap<number, readonly string[]>;
  /** department code -> its head */
  heads: ReadonlyMap<string, readonly string[]>;
  assistants: ReadonlyMap<string, readonly string[]>;
  /** department code -> people who belong to it */
  members: ReadonlyMap<string, readonly string[]>;
  agm: readonly string[];
  md: readonly string[];
  /** The person given the "HR & Admin head" role (Settings > Organisation): none or one. */
  hrAdminHead: readonly string[];
}

export const emptyDirectory = (): Directory => ({ levelHolders: new Map(), heads: new Map(), assistants: new Map(), members: new Map(), agm: [], md: [], hrAdminHead: [] });

/** The people any one of whom may approve, and the tokens that point at nobody yet (so the page can warn). */
export function resolveApprovers(tokens: readonly string[], ctx: { deptCode?: string | null }, dir: Directory): { userIds: string[]; nobody: string[] } {
  const ids = new Set<string>();
  const nobody: string[] = [];
  for (const t of tokens) {
    // A "both" choice is asked of everyone in any of its parts; a part nobody holds is what the page warns about.
    for (const one of partsOf(t)) {
      const found = peopleFor(one, ctx, dir);
      if (!found.length && !nobody.includes(one)) nobody.push(one);
      for (const id of found) ids.add(id);
    }
  }
  return { userIds: [...ids], nobody };
}

/** A token's single parts: itself, or the parts of a "both" choice. Unknown tokens have none. */
function partsOf(t: string): string[] {
  const p = parseToken(t);
  return !p ? [] : p.kind === "all" ? p.tokens : [t];
}

/** The people one single (not "both") token points at. */
function peopleFor(t: string, ctx: { deptCode?: string | null }, dir: Directory): readonly string[] {
  const p = parseToken(t);
  if (!p) return [];
  switch (p.kind) {
    case "level": return dir.levelHolders.get(p.n) ?? [];
    case "dept_head": return ctx.deptCode ? (dir.heads.get(ctx.deptCode) ?? []) : [];
    case "dept_assistant": return ctx.deptCode ? (dir.assistants.get(ctx.deptCode) ?? []) : [];
    case "head_of": return dir.heads.get(p.code) ?? [];
    case "agm": return dir.agm;
    case "md": return dir.md;
    case "hr_admin_head": return dir.hrAdminHead;
    default: return [];
  }
}

/**
 * Has a step been approved enough? `approvedBy` is who has approved it so far. The step is done when ANY ONE choice in its cell is
 * met: a single token is met by one person it points at; a "both" choice is met only when each of its parts is met by a DIFFERENT
 * person (so Admin alone, or one person who holds both levels and approves once, is not enough). For the approval flow (Quotations).
 */
export function isApproved(tokens: readonly string[], approvedBy: readonly string[], ctx: { deptCode?: string | null }, dir: Directory): boolean {
  const who = [...new Set(approvedBy)];
  const covers = (parts: string[], taken: Set<string>): boolean => {
    if (!parts.length) return true;
    const [first, ...rest] = parts;
    return peopleFor(first, ctx, dir).some((id) => who.includes(id) && !taken.has(id) && covers(rest, new Set([...taken, id])));
  };
  return tokens.some((t) => {
    const parts = partsOf(t);
    return parts.length > 0 && covers(parts, new Set());
  });
}

/**
 * Every way the choices of one step can be met by people other than `exclude` (the asker): one person for each part of a choice, all
 * different. A single token gives one set per person; a "both" choice (the head of the department and Level 11) gives one set per pair.
 * Empty when no choice can be met. For the "can anybody else approve this?" check at asking time.
 */
export function approverSets(tokens: readonly string[], ctx: { deptCode?: string | null }, dir: Directory, exclude: ReadonlySet<string> = new Set()): string[][] {
  const out: string[][] = [];
  for (const t of tokens) {
    const parts = partsOf(t);
    if (!parts.length) continue;
    const pick = (i: number, taken: string[]): void => {
      if (out.length >= 2000) return; // a long list of people only needs to show that one way exists
      if (i === parts.length) {
        out.push(taken);
        return;
      }
      for (const id of peopleFor(parts[i], ctx, dir)) if (!exclude.has(id) && !taken.includes(id)) pick(i + 1, [...taken, id]);
    };
    pick(0, []);
  }
  return out;
}

/** May this person raise the action? Holding one of the levels, belonging to one of the departments, or (for the website) coming in through the website. */
export function mayRequest(tokens: readonly string[], who: { levels: readonly number[]; deptCodes: readonly string[]; viaWebsite?: boolean }): boolean {
  return tokens.some((t) => {
    const p = parseToken(t);
    if (!p) return false;
    if (p.kind === "level") return who.levels.includes(p.n);
    if (p.kind === "dept") return who.deptCodes.includes(p.code);
    if (p.kind === "website") return !!who.viaWebsite;
    return false;
  });
}

/** The number of authority levels (13), for the pages and tests. */
export const LEVEL_COUNT = AUTHORITY_LEVELS.length;

/** What the page says when a step points at nobody yet. */
export function nobodyMessage(nobody: readonly string[], deptName?: (code: string) => string): string {
  return `Nobody is assigned yet: ${nobody.map((t) => tokenLabel(t, deptName)).join(", ")}.`;
}
