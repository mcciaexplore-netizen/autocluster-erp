/**
 * npm run setup:fresh
 * Sets up a NEW, empty database for a real customer copy of the ERP (for example AutoCluster's copy on AWS):
 *   1. every table, from db/fresh/erp-schema.sql, and HR Studio's schema (db/manual/2026-12-hrstudio.sql), in one transaction;
 *   2. the starting settings (organisation details asked for here, no demo company), CRM and Inventory lists, the default roles;
 *   3. the "AutoCluster go-live" module set (Settings > Modules; change it there later);
 *   4. Approvals' starting expense and HR request types, and a Payment Desk organisation;
 *   5. the first Admin, with the password typed here (hidden; handed straight to Better Auth, which stores it hashed).
 *
 * Refuses when DEMO_MODE is true, and when the database already has any table: it never changes an existing database.
 * Run it against the new database only, e.g.:
 *   npx tsx --env-file=.env.aws scripts/setup-fresh.ts        (the file holds DATABASE_URL for the new database)
 * Answers can also be piped in, one per line (name, short code, address, GSTIN, phone, email, admin name, admin email,
 * password, password again), for a scripted check.
 */
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { sql } from "drizzle-orm";
import { createAuth } from "../lib/auth/better-auth";
import { isDemoMode } from "../lib/auth/demo-mode";
import { passwordProblem } from "../lib/auth/password-rules";
import { AUTOCLUSTER_GO_LIVE_ON, MODULE_KEYS, offFor } from "../lib/modules";
import { DEFAULT_EMAIL_BODY_TEMPLATE, DEFAULT_EMAIL_SUBJECT_TEMPLATE, DEFAULT_WHATSAPP_TEMPLATE } from "../lib/reminder-templates";
import { DEFAULT_LEAD_EMAIL_BODY_TEMPLATE, DEFAULT_LEAD_EMAIL_SUBJECT_TEMPLATE, DEFAULT_LEAD_WHATSAPP_TEMPLATE } from "../lib/crm/templates";
import { DEFAULT_ORDER_EMAIL_BODY_TEMPLATE, DEFAULT_ORDER_EMAIL_SUBJECT_TEMPLATE, DEFAULT_ORDER_WHATSAPP_TEMPLATE } from "../lib/inventory/templates";
import { DEFAULT_READY_WHATSAPP_TEMPLATE } from "../lib/planning/templates";
import { DEFAULT_TERMS } from "../lib/settings-shared";
import { ensureCrmDefaults } from "../db/crm-defaults";
import { ensureInventoryDefaults } from "../db/inv-defaults";
import { ensureDefaultRoles, setUserRoles } from "../db/role-writer";
import { createSignInUser } from "../db/user-writer";
import { attachMember, cleanOrgInput, createOrganization } from "../db/payadv/org-writer";
import { ensureAdminPlatformAccess } from "../db/payadv/platform-writer";
import { paRoles } from "../db/schema-payadv";
import * as s from "../db/schema";
import { loadApprovalsLists } from "./demo-approvals";
import { DemoRun } from "./demo-kit";
import { scriptDb } from "./demo-data";
import { ensureVenueHalls } from "../lib/venues/halls-seed";

const lines: string[] = [];
let waiting: ((l: string) => void) | null = null;
const rl = createInterface({ input: process.stdin, terminal: false });
rl.on("line", (l) => (waiting ? (waiting(l), (waiting = null)) : lines.push(l)));

/** Asks one question. Hidden answers are read key by key on a terminal, so nothing is shown. */
function ask(question: string, hidden = false): Promise<string> {
  process.stdout.write(question);
  const tty = process.stdin.isTTY;
  if (hidden && tty) process.stdin.setRawMode?.(true);
  return new Promise((resolve) => {
    if (hidden && tty) {
      rl.pause();
      let typed = "";
      const onData = (buf: Buffer) => {
        for (const ch of buf.toString("utf8")) {
          if (ch === "\r" || ch === "\n") {
            process.stdin.setRawMode?.(false);
            process.stdin.off("data", onData);
            process.stdout.write("\n");
            rl.resume();
            return resolve(typed);
          }
          if (ch === "\u0003") process.exit(1);
          if (ch === "\u007f" || ch === "\b") typed = typed.slice(0, -1);
          else typed += ch;
        }
      };
      process.stdin.on("data", onData);
      return;
    }
    const done = (x: string) => {
      if (!tty) process.stdout.write(hidden ? "\n" : `${x.trim()}\n`);
      resolve(hidden ? x : x.trim());
    };
    const l = lines.shift();
    if (l !== undefined) return done(l);
    waiting = done;
  });
}

async function askUntil(question: string, check: (v: string) => string | null): Promise<string> {
  for (;;) {
    const v = await ask(question);
    const problem = check(v);
    if (!problem) return v;
    console.log(problem);
    if (!process.stdin.isTTY && lines.length === 0) throw new Error(`Stopped: ${problem}`);
  }
}

async function main() {
  if (isDemoMode()) {
    console.log("\nStopped: DEMO_MODE is true. A customer copy runs with demo mode off; remove DEMO_MODE (or set it to false) and run again. Nothing was changed.\n");
    process.exitCode = 1;
    return;
  }
  const { db, pool, where } = scriptDb();
  try {
    const existing = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from information_schema.tables where table_schema in ('public', 'hrstudio') and table_type = 'BASE TABLE'`,
    );
    if (Number(existing.rows[0].n) > 0) {
      console.log(`\nStopped: ${where} already has ${existing.rows[0].n} tables. This setup is only for a NEW, empty database. Nothing was changed.\n`);
      process.exitCode = 1;
      return;
    }

    console.log(`\nSet up a new ERP in ${where} (demo mode off).\n`);
    console.log("The organisation (shown on quotations, emails and the Payment Desk; change it later in Settings):");
    const orgName = await askUntil("  Name: ", (v) => (v.length < 2 ? "Please enter the organisation's name." : null));
    const code = (await askUntil("  Short code for document numbers, 2 to 12 letters or digits (e.g. ACDRI): ", (v) =>
      /^[A-Za-z0-9]{2,12}$/.test(v) ? null : "Use 2 to 12 letters or digits, no spaces.",
    )).toUpperCase();
    const orgAddress = await ask("  Address (Enter to skip): ");
    const orgGstin = (await askUntil("  GSTIN (Enter to skip): ", (v) => (!v || /^[0-9A-Za-z]{15}$/.test(v) ? null : "GSTIN must be 15 letters and digits."))).toUpperCase();
    const orgPhone = await ask("  Phone (Enter to skip): ");
    const orgEmail = (await askUntil("  Email (Enter to skip): ", (v) => (!v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : "That email doesn't look right."))).toLowerCase();
    cleanOrgInput({ name: orgName, code, address: orgAddress, email: orgEmail || null, phone: orgPhone || null, gstin: orgGstin || null });

    console.log("\nThe first Admin (can do everything, and adds everyone else):");
    const adminName = await askUntil("  Full name: ", (v) => (v.length < 2 ? "Please enter the full name." : null));
    const adminEmail = (await askUntil("  Email: ", (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : "That email doesn't look right."))).toLowerCase();
    let password = "";
    for (;;) {
      password = await ask("  Password (hidden): ", true);
      const problem = passwordProblem(password, { name: adminName, email: adminEmail });
      if (problem) {
        console.log(problem);
        if (!process.stdin.isTTY && lines.length === 0) throw new Error("Stopped: the password was not accepted. Nothing was changed.");
        continue;
      }
      if ((await ask("  Type it again (hidden): ", true)) !== password) {
        console.log("The two passwords don't match. Please try again.");
        if (!process.stdin.isTTY && lines.length === 0) throw new Error("Stopped: the passwords did not match. Nothing was changed.");
        continue;
      }
      break;
    }

    console.log("\n1/5  Creating every table...");
    const schemaSql = readFileSync("db/fresh/erp-schema.sql", "utf8");
    const hrSql = readFileSync("db/manual/2026-12-hrstudio.sql", "utf8").replace(/^\s*(BEGIN|COMMIT);\s*$/gim, "");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(schemaSql.replace(/--> statement-breakpoint/g, ""));
      await client.query(hrSql);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }

    console.log("2/5  Settings, CRM and Inventory lists, halls, roles...");
    const p = code;
    await db.insert(s.settings).values({
      id: 1,
      orgName,
      orgAddress,
      orgGstin,
      orgPhone,
      orgEmail,
      showOrgName: true,
      quotePrefix: `${p}/QT`,
      ticketPrefix: `${p}/TK`,
      leadPrefix: `${p}/EN`,
      invInPrefix: `${p}/IN`,
      invOutPrefix: `${p}/OUT`,
      invAdjPrefix: `${p}/ADJ`,
      venueBookingPrefix: `${p}/VB`,
      memberDiscountPct: "10",
      applyDiscountToNonMsme: true,
      gstPct: "18",
      homeStateCode: "27",
      quoteValidityDays: 30,
      defaultTerms: DEFAULT_TERMS,
      whatsappTemplate: DEFAULT_WHATSAPP_TEMPLATE,
      emailSubjectTemplate: DEFAULT_EMAIL_SUBJECT_TEMPLATE,
      emailBodyTemplate: DEFAULT_EMAIL_BODY_TEMPLATE,
      leadWhatsappTemplate: DEFAULT_LEAD_WHATSAPP_TEMPLATE,
      leadEmailSubjectTemplate: DEFAULT_LEAD_EMAIL_SUBJECT_TEMPLATE,
      leadEmailBodyTemplate: DEFAULT_LEAD_EMAIL_BODY_TEMPLATE,
      invOrderWhatsappTemplate: DEFAULT_ORDER_WHATSAPP_TEMPLATE,
      invOrderEmailSubjectTemplate: DEFAULT_ORDER_EMAIL_SUBJECT_TEMPLATE,
      invOrderEmailBodyTemplate: DEFAULT_ORDER_EMAIL_BODY_TEMPLATE,
      readyWhatsappTemplate: DEFAULT_READY_WHATSAPP_TEMPLATE,
      // 3. The "AutoCluster go-live" module set: everything else is switched off (Settings > Modules).
      disabledModules: offFor(AUTOCLUSTER_GO_LIVE_ON),
      knownModules: MODULE_KEYS,
    });
    await ensureCrmDefaults(db);
    await ensureInventoryDefaults(db);
    // The rate-card halls (the website books these; staff can change them in Venues > Halls).
    await ensureVenueHalls(db, "Rate card 1 Dec 2026 – 31 Mar 2027");
    const roles = await ensureDefaultRoles(db);
    await ensureAdminPlatformAccess(db);
    console.log(`3/5  Modules on: ${AUTOCLUSTER_GO_LIVE_ON.join(", ")} (and Settings).`);

    console.log("4/5  Approvals' starting lists and the Payment Desk organisation...");
    await loadApprovalsLists(db, () => {}, new DemoRun(db, () => {}, { fresh: true })); // a new database: the lists follow the ERP's
    const org = await createOrganization(db, { name: orgName, code, address: orgAddress, email: orgEmail || null, phone: orgPhone || null, gstin: orgGstin || null });

    console.log("5/5  The first Admin...");
    const auth = createAuth(db);
    const u = await createSignInUser(db, auth, { name: adminName, email: adminEmail, password });
    password = "";
    await setUserRoles(db, u.id, [roles.Admin]);
    const orgAdmin = (await db.select().from(paRoles)).find((r) => r.orgId === org.id && r.key === "ORG_ADMIN");
    if (orgAdmin) await attachMember(db, org.id, u.id, { roleIds: [orgAdmin.id] });

    console.log(`\nDone. ${adminName} can sign in as Admin with ${adminEmail}.`);
    console.log("Next: sign in, open Settings > Users > Import from Excel, download the onboarding workbook (templates/onboarding/ERPOne-onboarding.xlsx),");
    console.log("fill it in and upload it (or: npm run onboarding:import -- file.xlsx). Home shows a Set-up checklist until everything is in place.");
    console.log("Employees already in the meal app: npm run meals:import-employees (MEALS_DB_URL; check first, then --apply).\n");
  } finally {
    rl.close();
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
