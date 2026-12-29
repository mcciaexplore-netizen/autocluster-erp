/**
 * Which Vercel builds may run db/manual on the shared Preview database: the branch `preview` and Production, nothing else.
 * The script runs for real, with an address where no database answers (port 1 of this computer): a build that is allowed tries to
 * connect and fails there; a build that is skipped never tries.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function build(vars: Record<string, string>) {
  const r = spawnSync(process.execPath, ["scripts/vercel-db-manual.mjs"], {
    env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", DATABASE_URL: "postgresql://nobody@127.0.0.1:1/acdri_test_none", VERCEL: "1", ...vars },
    encoding: "utf8",
    timeout: 20_000,
  });
  return { code: r.status, out: r.stdout + r.stderr };
}

describe("db/manual on a Vercel build", () => {
  it.each(["feature/crm-group1", "integrate/29-dec", "main", "Preview", "preview-2", "fix/preview"])("skips the branch %s and lets the build carry on", (branch) => {
    const r = build({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: branch });
    expect(r.out.trim()).toBe(`db/manual skipped on branch ${branch}`);
    expect(r.code).toBe(0);
  });

  it("skips a Preview build that has no branch name", () => {
    const r = build({ VERCEL_ENV: "preview" });
    expect(r.out.trim()).toBe("db/manual skipped on branch (no name)");
    expect(r.code).toBe(0);
  });

  it.each([
    ["the branch preview", { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "preview" }],
    ["Production", { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main" }],
  ])("goes to the database for %s", (_name, vars) => {
    const r = build(vars);
    expect(r.out).not.toContain("skipped");
    expect(r.out).toContain("ECONNREFUSED");
    expect(r.code).not.toBe(0);
  });

  it("still refuses the real ERP's database, whatever the branch", () => {
    const r = build({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "preview", APP_ENV: "live" });
    expect(r.out).toContain("never touches the real ERP's database");
    expect(r.code).toBe(1);
  });
});
