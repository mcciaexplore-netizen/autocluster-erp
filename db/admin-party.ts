/**
 * Whose agreement is it? An incubatee is one of Admin's tenants with a profile in Incubation (inc_profiles). Its rent bills are made by Incubation, under its
 * own department, so Admin's "Make this month's drafts" leaves it out, and the other way round. For a query that has adm_tenants in it.
 */
import { sql, type SQL } from "drizzle-orm";
import { admTenants } from "./schema-admin";
import { incProfiles } from "./schema-incubation";

export type BillParty = "TENANT" | "INCUBATEE";

export const partyIs = (party: BillParty): SQL =>
  party === "INCUBATEE" ? sql`exists (select 1 from ${incProfiles} where ${incProfiles.tenantId} = ${admTenants.id})` : sql`not exists (select 1 from ${incProfiles} where ${incProfiles.tenantId} = ${admTenants.id})`;
