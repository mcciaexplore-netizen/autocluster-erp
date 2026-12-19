/**
 * Module 3 starting lists for the CRM: customer types, customer tags, payment terms, and the two new enquiry sources.
 * Safe to run any number of times: each list is only filled when it is empty, and the two sources are added once
 * (settings.crm_m3_defaults_at remembers), so nothing staff changed or deleted comes back. Free of Next.js imports.
 * (Done in code, not in db/manual SQL, so the test databases get the same lists.)
 */
import { eq, sql } from "drizzle-orm";
import { DEFAULT_CUSTOMER_TAGS, DEFAULT_CUSTOMER_TYPES, DEFAULT_PAYMENT_TERMS, NEW_SOURCES } from "../lib/crm/companies";
import type { DB, Tx } from "./client";
import { crmCustomerTags, crmCustomerTypes, crmPaymentTerms, crmSources, settings } from "./schema";

export async function ensureCrmModule3Defaults(db: DB | Tx): Promise<string[]> {
  // Done already (the marker is written in the same transaction as the lists): nothing to look at.
  const [done] = await db.select({ at: settings.crmM3DefaultsAt }).from(settings).where(eq(settings.id, 1));
  if (done?.at) return [];
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(4242011)`);
    const added: string[] = [];
    const lists = [
      [crmCustomerTypes, DEFAULT_CUSTOMER_TYPES, "customer types"],
      [crmCustomerTags, DEFAULT_CUSTOMER_TAGS, "customer tags"],
      [crmPaymentTerms, DEFAULT_PAYMENT_TERMS, "payment terms"],
    ] as const;
    for (const [table, values, label] of lists) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(table);
      if (n === 0) {
        await tx.insert(table).values(values.map((name, i) => ({ name, sortOrder: i + 1 })));
        added.push(label);
      }
    }
    const [set] = await tx.select({ at: settings.crmM3DefaultsAt }).from(settings).where(eq(settings.id, 1));
    // No settings row yet (a brand-new database): nothing to remember it in, and the sources are added with the first lists.
    if (set && !set.at) {
      const have = new Set((await tx.select({ name: crmSources.name }).from(crmSources)).map((r) => r.name.trim().toLowerCase()));
      const [{ top }] = await tx.select({ top: sql<number>`coalesce(max(${crmSources.sortOrder}), 0)::int` }).from(crmSources);
      const add = NEW_SOURCES.filter((n) => !have.has(n.toLowerCase()));
      // Only when the sources list has been set up at all: an empty list gets the usual defaults first (ensureCrmDefaults).
      if (have.size && add.length) {
        await tx.insert(crmSources).values(add.map((name, i) => ({ name, sortOrder: top + i + 1 })));
        added.push("sources");
      }
      if (have.size) await tx.update(settings).set({ crmM3DefaultsAt: new Date() }).where(eq(settings.id, 1));
    }
    return added;
  });
}
