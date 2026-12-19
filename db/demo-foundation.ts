/**
 * Demo data for the Foundation (Settings > Organisation), for db:reset and db:seed in demo mode only. Called from setUpDemoUsers
 * (db/demo-users.ts) once the demo people exist. The levels themselves are given in DEMO_USERS (roles "Level N: ..."); this adds the
 * rest: ACDRI's departments and the 23 approval rows, and made-up people as department heads, Assistant Managers, AGM and MD.
 * Everyone named here is a made-up demo person. Real heads, the AGM and the MD are assigned in Settings > Organisation, never in code.
 */
import { inArray } from "drizzle-orm";
import type { DB } from "./client";
import { ensureFoundation } from "./org-writer";
import { departments, deptPeople, orgLeaders } from "./schema";

/** Demo heads: one person heads several departments, as ACDRI's org chart does. Each department is the first of these codes that exists. */
const HEADS: { person: string; depts: string[][] }[] = [
  { person: "Meera Iyer", depts: [["RPT"], ["PPF"], ["DES"]] },
  { person: "Suresh Nair", depts: [["RPL"], ["ENV"], ["EV"]] },
  { person: "Anjali Pawar", depts: [["HR", "HRD"], ["ADMIN", "ADM"], ["SKILL"], ["INC"]] },
  { person: "Vikram Shah", depts: [["ACC", "FIN"], ["IT"]] },
  { person: "Neha Kulkarni", depts: [["BDCO"]] },
  { person: "Sanjay More", depts: [["PSM"]] },
];
const ASSISTANTS: { person: string; depts: string[][] }[] = [
  { person: "Priya Shah", depts: [["ENV"], ["RPL"]] },
  { person: "Rohan Deshpande", depts: [["RPT"]] },
];

export async function setUpDemoFoundation(db: DB, ids: Record<string, { id: string }>, opts: { log?: (m: string) => void } = {}) {
  const log = opts.log ?? (() => {});
  const added = await ensureFoundation(db);
  const codes = new Set((await db.select({ code: departments.code }).from(departments)).map((d) => d.code));
  const pick = (options: string[]) => options.find((c) => codes.has(c));
  const rows: (typeof deptPeople.$inferInsert)[] = [];
  const seen = new Set<string>();
  const add = (person: string, depts: string[][], position: "HEAD" | "ASSISTANT") => {
    const userId = ids[person]?.id;
    if (!userId) return;
    for (const options of depts) {
      const deptCode = pick(options);
      if (!deptCode) continue;
      const k = `${deptCode}|${position === "HEAD" ? "H" : userId}`;
      if (position === "HEAD" && seen.has(k)) continue; // one head per department
      seen.add(k);
      rows.push({ deptCode, userId, position });
    }
  };
  for (const h of HEADS) add(h.person, h.depts, "HEAD");
  for (const a of ASSISTANTS) add(a.person, a.depts, "ASSISTANT");
  if (rows.length) {
    await db.delete(deptPeople).where(inArray(deptPeople.deptCode, [...new Set(rows.map((r) => r.deptCode))]));
    await db.insert(deptPeople).values(rows);
  }
  const leaders = [
    ...(ids["Sunita Joshi"] ? [{ position: "AGM", userId: ids["Sunita Joshi"].id }] : []),
    ...(ids["Board Member"] ? [{ position: "MD", userId: ids["Board Member"].id }] : []),
  ];
  if (leaders.length) {
    await db.delete(orgLeaders);
    await db.insert(orgLeaders).values(leaders);
  }
  log(`Foundation: ${added.departmentsAdded} departments and ${added.rulesAdded} approval rows added, ${rows.length} head and Assistant Manager places and ${leaders.length} AGM/MD places given to demo people.`);
}
