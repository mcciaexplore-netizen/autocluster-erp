import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { inDepartments, type SessionUser } from "./dal";

/** The recruiter's departments as a condition on a column, for each table's usual alias. */
export const scopeOn = (u: SessionUser) => (col: SQL) => inDepartments(u, col);
export const jobsScope = (u: SessionUser) => inDepartments(u, sql`j.department_id`);
export const candidatesScope = (u: SessionUser) => inDepartments(u, sql`c.department_id`);
export const offersScope = (u: SessionUser) => inDepartments(u, sql`o.department_id`);
export const activityScope = (u: SessionUser) => inDepartments(u, sql`a.department_id`);

/** The current time, read once per request on the server (pages use it for "days in this stage"). */
export const serverNow = () => Date.now();
