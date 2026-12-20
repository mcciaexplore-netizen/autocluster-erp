/**
 * Guard for issue #37: database test files share one test database and run one after the other.
 * `app_users.email` and `auth_users.email` are unique, so two files that don't start by wiping the
 * database must never create a sign-in person with the same email, or the second file can't even start
 * ("duplicate key ... email (admin@alpha.test) already exists").
 * A file that calls wipe(...) first starts from an empty database and can use any email.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dir = path.resolve(__dirname, "..", "tests");
const files = readdirSync(dir).filter((f) => f.endsWith(".db.test.ts"));

/** Lines that create a person who can sign in (or a team member / app user directly). */
const CREATES_PERSON = /\b(makePerson|mkPerson|makeErpUser|createOrganizationWithAdmin|createSignInUser|createOrgMember|saveUser)\(|\b(appUsers|teamMembers|authUsers)\)\.values\(/;
const EMAIL = /["'`]([A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})["'`]/g;

function peopleEmails(source: string): string[] {
  const out: string[] = [];
  for (const line of source.split(/\r?\n/)) {
    if (!CREATES_PERSON.test(line) || /^\s*(async )?function /.test(line)) continue;
    for (const m of line.matchAll(EMAIL)) out.push(m[1].toLowerCase());
  }
  return out;
}

describe("database test files do not create the same sign-in email (issue #37)", () => {
  const usedBy = new Map<string, Set<string>>();
  for (const f of files) {
    const source = readFileSync(path.join(dir, f), "utf8");
    if (/\bwipe\(/.test(source)) continue; // starts from an empty database
    for (const email of peopleEmails(source)) usedBy.set(email, (usedBy.get(email) ?? new Set()).add(f));
  }

  it("scans the database test files", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(usedBy.size).toBeGreaterThan(20);
  });

  it("no email is created by two files that don't wipe the database first", () => {
    const clashes = [...usedBy].filter(([, f]) => f.size > 1).map(([email, f]) => `${email}: ${[...f].join(", ")}`);
    expect(clashes).toEqual([]);
  });

  it("the three Payment Desk files that used to share admin@alpha.test each have their own", () => {
    for (const f of ["payadv-email", "payadv-masters", "payadv-vendor-requests"]) {
      const mine = peopleEmails(readFileSync(path.join(dir, `${f}.db.test.ts`), "utf8"));
      expect(mine.filter((e) => e === "admin@alpha.test" || e === "admin@beta.test"), f).toEqual([]);
      expect(mine.some((e) => e.startsWith("admin@")), f).toBe(true);
    }
  });
});
