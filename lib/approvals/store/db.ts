import "server-only";

/**
 * ERPOne: the Approval System's database connection. The store functions (lib/approvals/store/*.ts) run the original App Hub queries
 * (quoted in each function's @original block) against the apr_* tables in db/schema-approvals.ts, on the ERP's own database.
 */
export { db } from "@/db";
export * from "@/db/schema-approvals";
