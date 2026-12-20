/**
 * Nothing outside tests/ may import from tests/ (Issue #55). The app, its type check and its build read lib/, app/, components/, db/, scripts/
 * and the rest; tests/ holds the test helpers and the test database set-up, and is for tests only. A file outside tests/ that imports from
 * it (for example a lib/ test that uses tests/fixed-clock.ts) breaks that rule: put such a test in tests/ (tests/unit for a plain one).
 *
 * This reads every source file outside tests/ and looks at what each one imports: `import ... from`, `export ... from`, `import "x"`,
 * `import("x")` and `require("x")`, with "@/tests/..." or a relative path that ends up inside tests/. A path written as a plain string
 * (vitest.config.ts names tests/db-setup.ts as a set-up file) is not an import and is not looked at.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const SKIPPED_FOLDERS = new Set(["node_modules", "coverage", "dist", "build", "out"]);

/** Every module name a source file imports (comments are ignored). */
function importsOf(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const found: string[] = [];
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?[^"'`;]*?\sfrom\s+["']([^"']+)["']/g,
    /\bimport\s+["']([^"']+)["']/g,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const re of patterns) for (const m of code.matchAll(re)) found.push(m[1]);
  return found;
}

/** Whether `spec`, written in the file `from` (a path below `root`), points into root/tests. */
function pointsIntoTests(root: string, from: string, spec: string): boolean {
  if (spec === "@/tests" || spec.startsWith("@/tests/")) return true;
  if (!spec.startsWith(".")) return false;
  const target = path.resolve(path.dirname(from), spec);
  const tests = path.join(root, "tests");
  return target === tests || target.startsWith(tests + path.sep);
}

/** "folder/file.ts: what it imports" for every file outside root/tests that imports from root/tests. */
function importsFromTests(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || SKIPPED_FOLDERS.has(entry.name) || full === path.join(root, "tests")) continue;
        walk(full);
      } else if (SOURCE_FILE.test(entry.name)) {
        for (const spec of importsOf(readFileSync(full, "utf8"))) if (pointsIntoTests(root, full, spec)) out.push(`${path.relative(root, full).split(path.sep).join("/")}: ${spec}`);
      }
    }
  };
  walk(root);
  return out.sort();
}

describe("nothing outside tests/ imports from tests/ (Issue #55)", () => {
  it("is true of this repository", () => {
    expect(importsFromTests(path.resolve(__dirname, "..", ".."))).toEqual([]);
  });

  it("would notice it: every way of importing from tests/ is found, and what is not an import is left alone", () => {
    const root = mkdtempSync(path.join(tmpdir(), "no-imports-from-tests-"));
    try {
      const put = (file: string, text: string) => {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), text);
      };
      put("lib/alias.ts", `import { a } from "@/tests/helpers";\n`);
      put("lib/deep/relative.test.ts", `import { b } from "../../tests/helpers";\n`);
      put("app/dynamic.tsx", `export const load = () => import("@/tests/helpers");\n`);
      put("scripts/required.mjs", `const c = require("../tests/helpers");\n`);
      put("components/reexport.ts", `export * from "@/tests/helpers";\n`);
      put("components/many.ts", `import {\n  one,\n  two,\n} from "@/tests/helpers";\n`);
      put("db/side-effect.ts", `import "@/tests/db-setup";\n`);
      // None of these is an import from tests/.
      put("lib/fine.ts", `import { x } from "@/lib/tests/helpers";\nimport { y } from "./tests/local";\nimport z from "../db/tests-like";\n`);
      put("lib/comment.ts", `// import { a } from "@/tests/helpers";\n/* import { b } from "@/tests/helpers"; */\nexport const note = "see tests/fixed-clock.ts";\n`);
      put("vitest.config.ts", `export default { globalSetup: ["tests/db-setup.ts"] };\n`);
      put("tests/helpers.ts", `import { fine } from "@/tests/other";\n`);
      put("node_modules/pkg/index.js", `require("../../tests/helpers");\n`);
      expect(importsFromTests(root)).toEqual([
        "app/dynamic.tsx: @/tests/helpers",
        "components/many.ts: @/tests/helpers",
        "components/reexport.ts: @/tests/helpers",
        "db/side-effect.ts: @/tests/db-setup",
        "lib/alias.ts: @/tests/helpers",
        "lib/deep/relative.test.ts: ../../tests/helpers",
        "scripts/required.mjs: ../tests/helpers",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
