/**
 * Who adjusts stock (Pratham's list, item 15; Pratik: "AGM or MD only"): the AGM (authority level 12) or the MD (level 13), and always with a
 * note that says why, which goes to History. The right `inventory.adjust` stays with the roles that hold it (nothing is taken away); the adjust
 * action and the buttons look at this rule as well. Plain data: safe in the browser, the server and the tests.
 */
export const STOCK_ADJUST_LEVELS: readonly number[] = [12, 13];

/** What anyone else is told, in plain words. */
export const ONLY_AGM_OR_MD_ADJUSTS = "Only the AGM or the MD adjusts stock. Ask your head of department to put the request, with the reason, to the AGM or the MD.";

/** The same rule for completing a stock count (it posts the differences as an adjustment) and for reversing a stock record. */
export const ONLY_AGM_OR_MD_COMPLETES_COUNT = "This count changes the stock, so only the AGM or the MD completes it. Ask them to open the count and press Complete count.";
/** A count that changes quantities, like an adjustment, says why. */
export const COUNT_NEEDS_NARRATION = "Please write a short note about why the stock is changing, for example “Two found short at the recount”.";
export const ONLY_AGM_OR_MD_REVERSES = "Only the AGM or the MD reverses a stock record. Ask your head of department to put the request, with the reason, to the AGM or the MD.";
