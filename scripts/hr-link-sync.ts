/**
 * npm run hr-link:sync -- [--from 2026-12-01] [--to 2026-12-31] [--user <app_users.id>] [--only attendance|leave] [--dry-run] [--list]
 *
 * Retry and backfill for the Attendance -> HR Studio link (lib/hr-link). Sends every finished Attendance day and every approved leave
 * that is not in HR Studio yet (from before the link existed, or skipped earlier because there was no matching employee, the
 * workspace was missing, and so on), updates what changed and takes out leave that was withdrawn. It is safe to run again and again:
 * what is already there is reported as "already there" and nothing is duplicated. It never creates an HR Studio employee.
 *
 * --dry-run  says what would happen and writes nothing (no HR Studio record, no Activity log line).
 * --list     also prints one line per day or leave (without it, only the totals and the people who were skipped).
 *
 * Reads the same environment as the app (.env.local): DATABASE_URL for ERP1, DATABASE_PATH for HR Studio's local file (or HR Studio's
 * cloud store when it is not set). Nothing here is a secret and nothing is printed that is not already in the Activity log.
 */
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

function option(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const from = option("from");
  const to = option("to");
  const only = option("only");
  if ((from && !day.test(from)) || (to && !day.test(to))) throw new Error("--from and --to must be dates like 2026-12-31.");
  if (only && only !== "attendance" && only !== "leave") throw new Error("--only must be attendance or leave.");
  // Loaded after dotenv, because the database client reads its address when it is first imported.
  const { backfillHrLink } = await import("../lib/hr-link/backfill");
  const result = await backfillHrLink({ from, to, userId: option("user"), only: only as "attendance" | "leave" | undefined, dryRun: flag("dry-run") });
  const skipped = new Map<string, number>();
  for (const o of result.outcomes) {
    if (flag("list")) console.log(`${o.kind}\t${o.date}\t${o.personName}\t${o.state}${o.reason ? ` (${o.reason})` : ""}${o.detail ? `: ${o.detail}` : ""}`);
    if (o.state === "skipped") {
      const key = `${o.personName}: ${o.reason ?? "error"}`;
      skipped.set(key, (skipped.get(key) ?? 0) + 1);
    }
  }
  if (!flag("list") && skipped.size) {
    console.log("Skipped:");
    for (const [key, n] of skipped) console.log(`  ${key} (${n})`);
  }
  console.log(`${flag("dry-run") ? "Dry run, nothing written. " : ""}${result.summary}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "The HR Studio sync failed.");
    process.exit(1);
  });
