/**
 * "Send to Purchase" on the Reorder list (Pratham's list, item 13): the items ticked become a DRAFT purchase request in the list of the head
 * of the department (Admin's list when it is urgent). The person who presses writes and sends nothing; the head completes it and sends it for
 * approval. Plain data and functions, safe in the browser, the server and the tests.
 */

/** Who may press it: the Store and Purchase people who see the Reorder list (Purchase holds inventory.reorder, Store holds inventory.receive). */
export const REORDER_TO_PURCHASE_PERMS = ["inventory.reorder", "inventory.receive"] as const;

/** The title of the draft: what it is and the day it was sent, e.g. "Reorder list, 22 Dec 2026". */
export const reorderDraftTitle = (day: string): string => `Reorder list, ${day}`;

/** Why, in the draft's reason box (the head can change it). */
export const reorderDraftReason = (sentBy: string): string =>
  `From the Inventory reorder list, sent to Purchase by ${sentBy}: these items are at or below their reorder level, or will run out before new stock can arrive.`;
