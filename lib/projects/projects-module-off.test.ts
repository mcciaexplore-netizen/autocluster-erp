/**
 * Issue #29 for Module 5: a module that is switched off in Settings > Modules refuses its pages and actions. Projects' own permissions
 * ("projects.") are taken out of everybody's access while it is off, but Settings > Projects is guarded by "settings.edit", which no module
 * owns, so the page and every action there must also ask that Projects is on.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Settings > Projects follows the Projects switch", () => {
  it("the page asks for the module", () => {
    expect(readFileSync("app/(app)/settings/projects/page.tsx", "utf8")).toMatch(/<AreaGate perm="settings\.edit" module="projects"/);
  });

  it("every action asks for the module", () => {
    const text = readFileSync("lib/actions/project-settings.ts", "utf8");
    const calls = text.match(/runAction\("settings\.edit"/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(9);
    expect((text.match(/\{ module: "projects" \}\)/g) ?? []).length).toBe(calls.length);
  });

  it("a project does not open by itself while Projects is off", () => {
    const text = readFileSync("db/lead-writer.ts", "utf8");
    expect(text).toMatch(/patch\.confirmedAt && \(await moduleIsOn\(tx, "projects"\)\)/);
  });

  it("the challan PDF, the project pages and every other Projects action are guarded by a projects.* permission (taken away while the module is off)", () => {
    expect(readFileSync("app/(app)/projects/challans/[id]/pdf/route.tsx", "utf8")).toMatch(/routeAllow\("projects\.view"\)/);
    expect(readFileSync("app/(app)/projects/layout.tsx", "utf8")).toMatch(/perm="projects\.view"/);
    for (const f of ["projects", "project-material", "project-plans"]) {
      const text = readFileSync(`lib/actions/${f}.ts`, "utf8");
      const perms = [...text.matchAll(/runAction\(\s*(\[[^\]]*\]|"[^"]+")/g)].map((m) => m[1]);
      expect(perms.length, f).toBeGreaterThan(0);
      for (const p of perms) expect(p, `${f}: ${p}`).toMatch(/projects\./);
    }
  });
});
