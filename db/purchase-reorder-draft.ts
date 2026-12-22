/**
 * "Send to Purchase" on the Reorder list (Pratham's list, item 13). The items ticked become a DRAFT purchase request that belongs to the head of
 * the department, or to Admin when it is urgent. The person who pressed writes and sends nothing: the head completes the draft and sends it
 * for approval (row 12), so the approval table and "only the head writes a request" stay as they are. Free of Next.js imports.
 */
import { and, eq, inArray } from "drizzle-orm";
import { readAccessOfUser } from "@/lib/auth/access";
import { reorderDraftReason, reorderDraftTitle } from "@/lib/inventory/to-purchase";
import { parseQty } from "@/lib/inventory/numbers";
import { writeRefusal } from "@/lib/purchase/access";
import { formatDate } from "@/lib/format";
import { todayInIndia } from "@/lib/tickets";
import type { DB } from "./client";
import { sendNotices } from "./notice-writer";
import { loadDirectory } from "./org-writer";
import { nameOf } from "./purchase-common";
import { PURCHASE_NOTICE_KIND } from "./purchase-notices";
import { isUrgentRaiser, saveRequest } from "./purchase-request-writer";
import { UserFacingError } from "./quote-writer";
import { departments, invItems } from "./schema";
import { purRequestLines, purRequests } from "./schema-purchase";

/** Admin is authority level 10 (lib/org/authority-levels.ts). */
const ADMIN_LEVEL = 10;
const OPEN_STATUSES = ["DRAFT", "ASKED", "APPROVED"];

export interface ReorderDraftInput {
  deptCode: string;
  urgent: boolean;
  /** Quantities are in the item's own unit. */
  lines: { itemId: string; qty: string }[];
}

/**
 * Whose list the draft goes to: the first head of the department who may write a purchase request for it (Admin, for an urgent one).
 * A plain message when nobody can, so the draft is never left where no one can reach it.
 */
async function pickOwner(db: DB, deptCode: string, urgent: boolean): Promise<string> {
  const dir = await loadDirectory(db);
  const candidates = urgent ? (dir.levelHolders.get(ADMIN_LEVEL) ?? []) : (dir.heads.get(deptCode) ?? []);
  if (!candidates.length) {
    throw new UserFacingError(urgent ? "Nobody is set as Admin yet, so an urgent request has nowhere to go. Ask your admin to set it up (Settings > Organisation)." : `No head is set for ${deptCode} yet. Ask your admin to set one (Settings > Organisation).`);
  }
  for (const id of [...candidates].sort()) {
    const access = await readAccessOfUser(db, id);
    if (!access) continue;
    const me = { id, grants: access.grants };
    if (!writeRefusal(me, deptCode, { adminRaiser: urgent && (await isUrgentRaiser(db, id)), urgency: urgent ? "URGENT" : "NORMAL" })) return id;
  }
  throw new UserFacingError(urgent ? "Admin cannot write purchase requests yet. Ask your admin to give the Admin role the right to make purchase requests." : `The head of ${deptCode} cannot write purchase requests yet. Ask your admin to give them the right.`);
}

export async function sendReorderToPurchase(db: DB, input: ReorderDraftInput, presserId: string): Promise<{ id: string; requestNo: string; ownerId: string; ownerName: string; urgent: boolean }> {
  const [dept] = await db.select({ code: departments.code, active: departments.isActive }).from(departments).where(eq(departments.code, input.deptCode));
  if (!dept) throw new UserFacingError("Please choose the department.");
  if (!dept.active) throw new UserFacingError(`${input.deptCode} is switched off. Please choose another department.`);
  const lines = input.lines.map((l) => ({ itemId: l.itemId, qty: parseQty(l.qty) }));
  if (!lines.length) throw new UserFacingError("Please tick at least one item.");
  for (const l of lines) if (!l.qty || Number(l.qty) <= 0) throw new UserFacingError("Please check the quantities: each ticked item needs a number above zero.");
  if (new Set(lines.map((l) => l.itemId)).size !== lines.length) throw new UserFacingError("An item is on the list twice. Please check the ticks.");

  // An item that is already in a request that is not finished is not asked for twice.
  const open = await db
    .select({ item: invItems.name, no: purRequests.requestNo })
    .from(purRequestLines)
    .innerJoin(purRequests, eq(purRequests.id, purRequestLines.requestId))
    .innerJoin(invItems, eq(invItems.id, purRequestLines.itemId))
    .where(and(inArray(purRequestLines.itemId, lines.map((l) => l.itemId)), inArray(purRequests.status, OPEN_STATUSES)));
  if (open.length) {
    const first = open[0];
    throw new UserFacingError(`${first.item} is already in purchase request ${first.no}, which is not finished. Untick it, or ask about that request first.`);
  }

  const urgent = !!input.urgent;
  const ownerId = await pickOwner(db, input.deptCode, urgent);
  const sentBy = await nameOf(db, presserId);
  const made = await saveRequest(
    db,
    null,
    {
      deptCode: input.deptCode,
      title: reorderDraftTitle(formatDate(todayInIndia())),
      reason: reorderDraftReason(sentBy),
      urgency: urgent ? "URGENT" : "NORMAL",
      lines: lines.map((l) => ({ itemId: l.itemId, description: "", quantity: l.qty!, unit: "" })),
    },
    ownerId,
    { via: presserId },
  );
  const ownerName = await nameOf(db, ownerId);
  await sendNotices(db, PURCHASE_NOTICE_KIND, [
    { userId: ownerId, title: `Draft purchase request ${made.requestNo} from the Reorder list`, body: `${sentBy} sent ${lines.length} ${lines.length === 1 ? "item" : "items"} for ${input.deptCode}${urgent ? " (urgent)" : ""}. Please complete it and send it for approval.`, link: `/purchase/requests/${made.id}`, key: `reorder-draft:${made.id}` },
  ]);
  return { id: made.id, requestNo: made.requestNo, ownerId, ownerName, urgent };
}
