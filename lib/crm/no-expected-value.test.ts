/**
 * Issue #35: ACDRI removed "Expected value" and "Assign to" from the CRM. The amounts and the assignee stay in the database, but no
 * board column, card, list column, sort, filter, enquiry panel, Excel file or import template shows or asks for them. These checks read
 * the screens' source so a later change cannot quietly bring one back.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SCREENS = [
  "components/crm/crm-board.tsx",
  "components/crm/lead-card.tsx",
  "components/crm/crm-list.tsx",
  "components/crm/crm-toolbar.tsx",
  "components/crm/lead-detail.tsx",
  "components/crm/lead-bits.tsx",
  "lib/crm/excel.ts",
  "lib/crm/import.ts",
  "app/(app)/customers/[id]/page.tsx",
];
const BANNED = [/Expected value/i, /expectedValue/, /Assign to/i, /Assigned to/, /assignedToName/, /Initials/, /bulkAssign/];

describe("the CRM shows no expected value and no assignee (issue #35)", () => {
  it.each(SCREENS)("%s has none of them", (file) => {
    const text = readFileSync(file, "utf8");
    for (const re of BANNED) {
      // The enquiry panel still lists an activity's own "assigned" person (a task, not the enquiry), by name only.
      const body = file.endsWith("lead-detail.tsx") ? text.replace(/a\.assignedToName/g, "") : text;
      expect(re.test(body), `${file}: ${re}`).toBe(false);
    }
  });

  it("the list and the filters have no Expected close column, sort or filter", () => {
    for (const file of ["components/crm/crm-list.tsx", "components/crm/crm-toolbar.tsx", "components/crm/use-crm-filters.ts", "lib/crm/excel.ts"]) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/Expected close|expectedCloseDate|CLOSE_FILTERS/);
    }
  });

  it("the server has no bulk assign any more", () => {
    expect(readFileSync("lib/actions/crm.ts", "utf8")).not.toMatch(/bulkAssign/);
    expect(readFileSync("db/lead-writer.ts", "utf8")).not.toMatch(/bulkAssign/);
  });

  it("the enquiry form still keeps what an enquiry already has when it is edited or made", () => {
    const actions = readFileSync("lib/actions/crm.ts", "utf8");
    expect(actions).toMatch(/input\.expectedValuePaise = null;\s*\n\s*input\.assignedTo = null;/);
    expect(actions).toMatch(/input\.expectedValuePaise = kept\?\.v \?\? null;\s*\n\s*input\.assignedTo = kept\?\.a \?\? null;/);
  });
});
