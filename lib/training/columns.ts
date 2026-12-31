/** The columns of Skill Development's Excel files, shared by the template, the reader and the preview. No database, no Excel library here. */
export interface ImportColumn { key: string; header: string; required?: boolean; width: number; example: string }

export const LIST_COLUMNS: ImportColumn[] = [
  { key: "title", header: "Title", required: true, width: 44, example: "Example: Basics of CAD" },
  { key: "kind", header: "Kind", width: 24, example: "Training programme" },
  { key: "fee", header: "Fee (Rs)", width: 14, example: "2500" },
  { key: "payMethod", header: "How the fee is paid", width: 32, example: "For each person" },
  { key: "description", header: "Description", width: 60, example: "Two days, for beginners" },
];
export const PEOPLE_COLUMNS: ImportColumn[] = [
  { key: "name", header: "Name", required: true, width: 32, example: "Example: Demo Person" },
  { key: "phone", header: "Phone", required: true, width: 18, example: "90001 00001" },
  { key: "email", header: "Email", width: 30, example: "person@demo.example" },
  { key: "organisation", header: "Organisation", width: 32, example: "Demo Company" },
  { key: "designation", header: "Designation", width: 22, example: "Engineer" },
  { key: "fee", header: "Fee (Rs)", width: 14, example: "" },
  { key: "feeReason", header: "Reason for another fee", width: 34, example: "" },
];
export const IMPORT_KINDS = { list: { sheet: "Programmes", columns: LIST_COLUMNS, one: "programme", many: "programmes" }, people: { sheet: "Participants", columns: PEOPLE_COLUMNS, one: "person", many: "people" } } as const;
export type ImportKind = keyof typeof IMPORT_KINDS;
export const MAX_ROWS = 500;

export interface ImportRow { rowNo: number; raw: Record<string, string> }
export interface ImportResult { good: number; bad: { rowNo: number; name: string; problem: string }[] }
