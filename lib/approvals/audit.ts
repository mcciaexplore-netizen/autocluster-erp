import "server-only";
import type { ApprovalsUser } from "./host-adapter";
import { insertAdminAudit } from "./store/roles-audit";

export type AuditEntity = "historical_import" | "category" | "hr_category" | "branch" | "department" | "publication_type" | "publication" | "budget" | "setting" | "role" | "approver_rule" | "form_fields" | "watcher";

/** Every admin change to masters, rules, roles and settings leaves a row here. Request history is in apr_approval_events instead. */
export async function recordAudit(
  actor: Pick<ApprovalsUser, "id" | "name">,
  entity: AuditEntity,
  entityId: string | null,
  action: "create" | "update" | "delete" | "merge" | "grant" | "revoke",
  summary: string,
  before?: unknown,
  after?: unknown,
) {
  await insertAdminAudit({
    actorUserId: actor.id, actorName: actor.name, entity, entityId, action, summary,
    before: before === undefined ? null : before, after: after === undefined ? null : after,
  });
}
