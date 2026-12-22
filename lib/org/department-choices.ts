/**
 * Departments offered as a choice (a filter, a dropdown, a board, a dashboard breakdown). Settings > Organisation is the one list: a
 * department switched off there leaves every new choice, but it is never deleted, so a record that already uses it keeps its name and
 * can keep it. Pass the codes such a record holds in `alsoKeep` (the customer being edited, the item being edited, ...).
 */
export function departmentChoices<T extends { code: string; isActive: boolean }>(all: readonly T[], alsoKeep: readonly string[] = []): T[] {
  return all.filter((d) => d.isActive || alsoKeep.includes(d.code));
}
