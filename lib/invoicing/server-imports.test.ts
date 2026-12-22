import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A server component cannot call a function, or read a table, that lives in a "use client" file: it only gets a reference to it and fails when the
 * page opens ("Attempted to call rs() from the server but rs is on the client"). The Invoicing lists once did exactly that and only showed it on
 * a real page. So: in components/invoicing, a file that is not a client file may import only components (PascalCase names such as Notice) from the
 * client files beside it; shared plain helpers and tables live in ./format.
 */
const DIR = path.resolve(__dirname, "../../components/invoicing");
const files = fs.readdirSync(DIR).filter((f) => /\.(tsx|ts)$/.test(f));
const isClient = (src: string) => /^\s*["']use client["']/.test(src);
const read = (f: string) => fs.readFileSync(path.join(DIR, f), "utf8");
const clientModules = new Set(files.filter((f) => isClient(read(f))).map((f) => f.replace(/\.(tsx|ts)$/, "")));

describe("Invoicing server components import only components from client files", () => {
  const servers = files.filter((f) => !isClient(read(f)));

  it("there are server files to check, and the shared helpers are in a file that is not a client file", () => {
    expect(servers.length).toBeGreaterThan(0);
    expect(servers).toContain("format.ts");
    expect(clientModules.has("doc-parts")).toBe(true);
    expect(clientModules.has("format")).toBe(false);
  });

  for (const f of servers) {
    it(`${f}`, () => {
      const src = read(f);
      const bad: string[] = [];
      for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*["']\.\/([\w-]+)["']/g)) {
        if (!clientModules.has(m[2])) continue;
        for (const raw of m[1].split(",")) {
          const name = raw.trim().split(/\s+as\s+/)[0].trim();
          if (name && !/^[A-Z][a-z]/.test(name)) bad.push(`${name} from ./${m[2]}`);
        }
      }
      expect(bad).toEqual([]);
    });
  }
});
