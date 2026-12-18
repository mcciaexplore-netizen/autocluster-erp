// Stops drizzle-kit from changing any database that isn't on this computer.
// Plain Node only (no "@/..." imports): drizzle.config.ts loads it outside Next.js.

/** drizzle-kit commands that write to a database. generate, export, check and studio only read or write files. */
export const DB_CHANGING_COMMANDS = ["push", "migrate", "drop", "up"] as const;

export const ALLOW_FLAG = "ALLOW_REMOTE_DB_CHANGES";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", ""]);

/** The host part of a Postgres connection string, lower case. "" for a Unix socket. */
export function databaseHost(url: string): string {
  const m = /^postgres(?:ql)?:\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^/:?#]*)/i.exec(url.trim());
  if (!m) return "unknown";
  const host = m[1].toLowerCase();
  // postgres://user@/db?host=/tmp is a Unix socket on this computer.
  if (!host) return /[?&]host=\//.test(url) ? "" : "unknown";
  return host;
}

export function isLocalDatabase(url: string): boolean {
  return LOCAL_HOSTS.has(databaseHost(url));
}

/** The drizzle-kit command in this run, from the command line (e.g. "push"), or null. */
export function drizzleCommand(argv: readonly string[]): string | null {
  const i = argv.findIndex((a) => /drizzle-kit(\.(c?js|mjs))?$|drizzle-kit[/\\]bin/.test(a));
  const rest = i >= 0 ? argv.slice(i + 1) : argv.slice(2);
  return rest.find((a) => !a.startsWith("-")) ?? null;
}

/**
 * The reason to refuse, or null when it's fine to go on.
 * allowFlag is the value set for this one run (read before any .env file is loaded).
 */
export function remoteChangeRefusal(command: string | null, url: string, allowFlag: string | undefined): string | null {
  if (!command || !(DB_CHANGING_COMMANDS as readonly string[]).includes(command)) return null;
  if (isLocalDatabase(url)) return null;
  if (allowFlag === "yes") return null;
  return [
    `Refused: "drizzle-kit ${command}" would change the database at ${databaseHost(url)}, which isn't on this computer.`,
    `Changes to the live or Preview database go in as checked, additive SQL.`,
    `If you really mean it for this one run, put ${ALLOW_FLAG}=yes in front of the command, for example:`,
    `  ${ALLOW_FLAG}=yes npx drizzle-kit ${command} --strict`,
  ].join("\n");
}
