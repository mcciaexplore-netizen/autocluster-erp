/**
 * The "Next step" line: what happens next with a form, an enquiry or a request, and who does it. Plain functions; the people come from
 * Settings > Organisation (db/next-step.ts reads them).
 */
import { parseToken, resolveApprovers, type Directory } from "@/lib/org/approval-table";
import { levelName } from "@/lib/org/authority-levels";

export interface NextStep {
  /** "Assistant Manager of Rapid Prototyping checks this form (Demo Name)". The page puts "Next:" before it. */
  text: string;
  /** Nobody is set for this step: what is missing, in plain words, and where it is set. */
  missing: { text: string; href: string; where: string } | null;
  /** Another page where the step is done. */
  link: { href: string; label: string } | null;
}

const ORGANISATION = { href: "/settings/organisation", where: "Settings > Organisation" };
const USERS = { href: "/settings/users", where: "Settings > Users" };

/** "A, B and C", and "A, B, C and 4 more" for a long list. */
export function namesText(names: readonly string[], most = 3): string {
  const l = [...new Set(names.filter(Boolean))];
  if (l.length <= most) return l.length < 2 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`;
  return `${l.slice(0, most).join(", ")} and ${l.length - most} more`;
}

export const step = (text: string, link: NextStep["link"] = null): NextStep => ({ text, missing: null, link });

/** One role's step: "<role> <does something> (<names>)", or what is missing when nobody has the role. */
export function roleStep(role: string, does: string, names: readonly string[], missing: NextStep["missing"], link: NextStep["link"] = null): NextStep {
  return { text: `${role} ${does}${names.length ? ` (${namesText(names)})` : ""}`, missing: names.length ? null : missing, link };
}

export type DeptRole = "HEAD" | "ASSISTANT";
export const deptRoleName = (r: DeptRole, dept: string) => `${r === "HEAD" ? "HOD" : "Assistant Manager"} of ${dept}`;
export const deptMissing = (r: DeptRole, dept: string, onlyPreparer = false, instead = ""): NonNullable<NextStep["missing"]> => ({
  text: onlyPreparer ? `The only Assistant Manager of ${dept} prepared this, and someone else has to check it${instead ? `: the HOD (${instead}) can` : ""}. Add another one` : `${dept} has no ${r === "HEAD" ? "head" : "Assistant Manager"} yet${instead ? `, so the HOD (${instead}) can check it` : ""}. Set one`,
  ...ORGANISATION,
});
export const NO_DEPARTMENT: NonNullable<NextStep["missing"]> = { text: "No department is chosen yet, so nobody can be named", href: "", where: "" };

/** A step anyone of an authority level does ("Quotation team makes the quotation"). */
export const levelStep = (level: number, does: string, names: readonly string[], link: NextStep["link"] = null, role = `${levelName(level)}${level === 2 ? " team" : ""}`): NextStep =>
  roleStep(role, does, names, { text: `Nobody has the level ${levelName(level)} yet. Give it to someone`, ...USERS }, link);

const roleOf = (token: string, dept: string): string => {
  const p = parseToken(token);
  if (!p) return token;
  switch (p.kind) {
    case "dept_head": return deptRoleName("HEAD", dept);
    case "dept_assistant": return deptRoleName("ASSISTANT", dept);
    case "head_of": return `HOD of ${p.code}`;
    case "agm": return "AGM";
    case "md": return "MD";
    case "hr_admin_head": return "HR & Admin head";
    case "level": return levelName(p.n);
    case "all": return p.tokens.map((t) => roleOf(t, dept)).join(" and ");
    default: return token;
  }
};

/** Who gives the approval that is waited for: "HOD of Environmental Testing", "AGM or MD". */
export const approverRoles = (tokens: readonly string[], dept: string): string => tokens.map((t) => roleOf(t, dept)).join(" or ");

/** A request waiting for its first or final approval. `names` are the people who can decide it now. */
export function approvalStep(a: { stage: string; tokens: readonly string[]; dept: string; deptCode: string | null; names: readonly string[] }, dir: Directory): NextStep {
  const which = a.stage === "FINAL" ? "final" : "first";
  const nobodySet = resolveApprovers(a.tokens, { deptCode: a.deptCode }, dir).userIds.length === 0;
  return {
    text: `${approverRoles(a.tokens, a.dept)} gives the ${which} approval${a.names.length ? ` (${namesText(a.names)})` : ""}`,
    missing: a.names.length ? null : { text: nobodySet ? "Nobody is set for this yet. Set them" : "The people set for this already took part in the request, and someone else has to approve. Add another person", ...ORGANISATION },
    link: null,
  };
}

/** The same in one line, for the places that already say "Waiting for approval". */
export const nextStepText = (s: NextStep) => `${s.text}${s.missing ? `. ${s.missing.text}${s.missing.where ? ` in ${s.missing.where}` : ""}` : ""}`;
