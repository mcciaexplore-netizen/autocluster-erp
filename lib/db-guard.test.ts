import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { databaseHost, drizzleCommand, isLocalDatabase, remoteChangeRefusal } from "./db-guard";

const REMOTE = "postgres://u:p@ep-example-123.ap-south-1.aws.neon.tech/neondb?sslmode=require";
const LOCAL = "postgres://me@localhost:5432/acdri";

describe("drizzle-kit guard", () => {
  it("knows which databases are on this computer", () => {
    expect(isLocalDatabase(LOCAL)).toBe(true);
    expect(isLocalDatabase("postgresql://me@127.0.0.1/x")).toBe(true);
    expect(isLocalDatabase("postgres://me@[::1]:5432/x")).toBe(true);
    expect(isLocalDatabase("postgres://me@/x?host=/tmp")).toBe(true);
    expect(isLocalDatabase(REMOTE)).toBe(false);
    expect(isLocalDatabase("not a url")).toBe(false);
    expect(databaseHost(REMOTE)).toBe("ep-example-123.ap-south-1.aws.neon.tech");
  });

  it("reads the command from the command line", () => {
    expect(drizzleCommand(["node", "/x/node_modules/.bin/drizzle-kit", "push", "--strict"])).toBe("push");
    expect(drizzleCommand(["node", "/x/node_modules/drizzle-kit/bin.cjs", "--verbose", "migrate"])).toBe("migrate");
    expect(drizzleCommand(["node", "/x/node_modules/.bin/drizzle-kit", "export"])).toBe("export");
  });

  it("refuses push, migrate and drop on a remote database unless allowed for this run", () => {
    for (const cmd of ["push", "migrate", "drop", "up"]) {
      expect(remoteChangeRefusal(cmd, REMOTE, undefined)).toMatch(/Refused/);
      expect(remoteChangeRefusal(cmd, REMOTE, "true")).toMatch(/Refused/);
      expect(remoteChangeRefusal(cmd, REMOTE, "yes")).toBeNull();
      expect(remoteChangeRefusal(cmd, LOCAL, undefined)).toBeNull();
    }
    for (const cmd of ["generate", "export", "check", "studio", null]) {
      expect(remoteChangeRefusal(cmd, REMOTE, undefined)).toBeNull();
    }
  });

  it("drizzle-kit push really stops before connecting on a remote address", () => {
    const root = path.resolve(__dirname, "..");
    const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL_UNPOOLED: REMOTE, DATABASE_URL: REMOTE };
    delete env.ALLOW_REMOTE_DB_CHANGES;
    const run = spawnSync("npx", ["drizzle-kit", "push", "--strict"], { cwd: root, env, encoding: "utf8", timeout: 60_000 });
    expect(run.status).toBe(1);
    expect(run.stderr + run.stdout).toMatch(/Refused: "drizzle-kit push" would change the database at ep-example-123/);
  }, 60_000);
});
