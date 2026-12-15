/**
 * The ERPOne onboarding workbook (generic: any new customer copy): one tab per list, shared by the template maker (make-template.ts) and the import
 * (import.ts), so the two can never disagree about a tab's name or its columns.
 *
 * Layout of every data tab:
 *   row 1  "How to fill this in" (one merged, wrapped cell)
 *   row 2  the column headings (a * marks a column that must be filled in)
 *   row 3  ONE example row, with "Example" in the first column ("Skip?")
 *   row 4+ the company's own rows (dropdowns and formats are set up to row 503: 500 rows per tab)
 * The rule for leaving a row out: anything written in the "Skip?" column (the example row says "Example"). The import finds
 * the headings by their text, so moving columns around does no harm.
 * Plain module: no Next.js, no database.
 */
import { DEFAULT_ROLES } from "../../lib/auth/permissions";

export const SKIP_HEADER = "Skip?";
export const EXAMPLE_MARK = "Example";
export const FIRST_DATA_ROW = 4;
/** 500 rows with dropdowns per tab: rows 4 to 503. */
export const LAST_VALIDATED_ROW = FIRST_DATA_ROW + 499;
/** How dates are written in the workbook (real Excel dates are accepted too). */
export const DATE_HINT = "DD-MM-YYYY, e.g. 01-04-2024";
/** A GSTIN that is clearly an example (never a real one). */
export const EXAMPLE_GSTIN = "27AAAAA0000A1Z5 (example)";

export const YES_NO = ["Yes", "No"] as const;
export const FORMS = ["HR", "Spending", "Budget"] as const;
export const EVERYONE = "Everyone";
export const ROLE_NAMES = DEFAULT_ROLES.map((r) => r.name);

export type ListSource = { values: readonly string[] } | { tab: string; column: string };

export interface Column {
  key: string;
  header: string;
  width: number;
  required?: boolean;
  /** A dropdown. strict = only these values; otherwise a warning only (several values, or one not in the list yet). */
  list?: ListSource;
  strict?: boolean;
  /** The example row's value. */
  example: string | number | Date;
  /** The little prompt Excel shows when the cell is chosen. */
  prompt?: string;
}

export interface TabDef {
  name: string;
  title: string;
  note: string;
  columns: Column[];
}

const skip: Column = { key: "skip", header: SKIP_HEADER, width: 9, list: { values: [EXAMPLE_MARK, "Skip"] }, strict: false, example: EXAMPLE_MARK, prompt: "Leave empty to import this row. Anything here leaves the row out." };

export const TAB = {
  organisation: "Organisation",
  departments: "Departments",
  branches: "Branches",
  designations: "Designations",
  staff: "Staff",
  levels: "Approval levels",
  vendors: "Vendors",
  authorities: "Recommending authorities",
  hrOnly: "HR-only employees",
} as const;

export const TABS: TabDef[] = [
  {
    name: TAB.organisation,
    title: "Organisation (for the Payment Desk)",
    note:
      "Fill in ONE row: the company the Payment Desk works for. It is only used when the ERP has no Payment Desk organisation yet; if it already has one, this tab is left alone. The short code (2 to 12 letters or digits, e.g. EXPL) becomes part of every Payment Advice number and can't be changed later.",
    columns: [
      skip,
      { key: "name", header: "Organisation name", width: 40, required: true, example: "Example Pvt Ltd" },
      { key: "code", header: "Short code", width: 14, required: true, example: "EXPL", prompt: "2 to 12 letters or digits. Part of every Payment Advice number." },
      { key: "address", header: "Address", width: 40, example: "1 Example Road, Pune 411001" },
      { key: "email", header: "Email", width: 28, example: "accounts@example.com" },
      { key: "phone", header: "Phone", width: 16, example: "02000000000" },
      { key: "gstin", header: "GSTIN", width: 22, example: EXAMPLE_GSTIN, prompt: "15 characters. The example row shows a made-up one." },
    ],
  },
  {
    name: TAB.departments,
    title: "Departments",
    note:
      "One row per department. Code: 2 to 10 letters or digits starting with a letter (e.g. LAB, HR); it never changes once saved. Lab department = Yes for a department that offers tests and services (it then appears in quotations, the rate card, planning and enquiry routing); No for office departments such as Admin, Finance or HR. Sort order: the position in lists (1 first); leave empty to add at the end. A code that is already in the ERP is updated (name, lab), not added twice.",
    columns: [
      skip,
      { key: "code", header: "Code", width: 10, required: true, example: "EXL", prompt: "2 to 10 letters or digits, starting with a letter." },
      { key: "name", header: "Name", width: 36, required: true, example: "Example Testing Lab" },
      { key: "isLab", header: "Lab department", width: 16, required: true, list: { values: YES_NO }, strict: true, example: "Yes", prompt: "Yes: offers tests and services. No: an office department." },
      { key: "sortOrder", header: "Sort order", width: 11, example: 1, prompt: "1 = first in lists. Leave empty to add at the end." },
    ],
  },
  {
    name: TAB.branches,
    title: "Branches",
    note: "One row per branch or site. Code is optional: up to 10 letters, digits or dashes (e.g. PUNE). A branch name already in the ERP is updated, not added twice.",
    columns: [
      skip,
      { key: "name", header: "Name", width: 30, required: true, example: "Example Head Office" },
      { key: "code", header: "Code", width: 12, example: "EHO" },
    ],
  },
  {
    name: TAB.designations,
    title: "Designations",
    note: "One row per job title used in the company (e.g. Engineer, Manager). A name already in the ERP is left as it is.",
    columns: [skip, { key: "name", header: "Name", width: 34, required: true, example: "Example Engineer" }],
  },
  {
    name: TAB.staff,
    title: "Staff (people who use the ERP)",
    note:
      "One row per person who uses the ERP. Email is how a person is recognised: a second import with the same email updates them, never adds them twice. Department codes: the codes from the Departments tab, several separated by commas (e.g. LAB, HR); leave empty for all departments. Role: one of the ERP roles (Settings > Roles). Branch and Designation: names from those tabs. Can sign in: Yes gives them a sign-in with a temporary password nobody sees; after the import, open Settings > Users and use Reset password for each person to get a password to give them (they must change it when they first sign in). No = name only (e.g. a shop-floor operator who never signs in). Every person here also gets an HR Studio record and a Payment Desk staff entry automatically.",
    columns: [
      skip,
      { key: "name", header: "Full name", width: 26, required: true, example: "Asha Example" },
      { key: "email", header: "Email", width: 30, required: true, example: "asha.example@example.com" },
      { key: "mobile", header: "Mobile", width: 14, example: "9800000000", prompt: "10-digit mobile number." },
      { key: "departments", header: "Department codes", width: 18, list: { tab: TAB.departments, column: "code" }, strict: false, example: "EXL", prompt: "Codes from the Departments tab, separated by commas. Empty = all departments. Several: LAB, HR." },
      { key: "role", header: "Role", width: 18, required: true, list: { values: ROLE_NAMES }, strict: true, example: "Manager" },
      { key: "branch", header: "Branch", width: 22, list: { tab: TAB.branches, column: "name" }, strict: false, example: "Example Head Office" },
      { key: "designation", header: "Designation", width: 20, list: { tab: TAB.designations, column: "name" }, strict: false, example: "Example Engineer" },
      { key: "canSignIn", header: "Can sign in", width: 12, required: true, list: { values: YES_NO }, strict: true, example: "Yes" },
    ],
  },
  {
    name: TAB.levels,
    title: "Approval levels (Approvals)",
    note:
      "Who approves which requests, one row per level. Form: HR (HR requests), Spending (both expense forms) or Budget. Level number: 1, 2, 3... in order, up to 6 levels per form. BUDGET levels start at 2, because level 1 of a budget is always the approver its requester picks; the levels here come after that person. From / Below amount (in rupees): the level applies when the amount is at least From and less than Below; leave Below empty for no upper limit. Approver emails: one or more people from the Staff tab, separated by commas; the first one who is not the requester decides. Each approver needs Can sign in = Yes and a role with the HR approver / Spending approver or Final approver permission (e.g. Manager or Admin). A form listed here has ALL its levels replaced by these rows; a form not listed keeps what it has.",
    columns: [
      skip,
      { key: "form", header: "Form", width: 12, required: true, list: { values: FORMS }, strict: true, example: "Spending" },
      { key: "level", header: "Level number", width: 13, required: true, example: 1 },
      { key: "label", header: "Level name", width: 26, required: true, example: "Head of department" },
      { key: "from", header: "From amount (₹)", width: 16, example: 0, prompt: "In rupees. Empty = 0." },
      { key: "below", header: "Below amount (₹)", width: 16, example: 50000, prompt: "In rupees. Empty = no upper limit." },
      { key: "approvers", header: "Approver emails", width: 40, required: true, example: "asha.example@example.com", prompt: "Emails from the Staff tab, separated by commas." },
    ],
  },
  {
    name: TAB.vendors,
    title: "Vendors (Payment Desk) = suppliers (Inventory)",
    note:
      "One row per vendor. Vendors in the Payment Desk and suppliers in Inventory are ONE list: each vendor here also appears as a supplier. A vendor is recognised by its GSTIN, or by its company name when it has none, so importing again updates it. Phone: 10 digits (+91 allowed). GSTIN: 15 characters. MSME: Yes or No; Udyam number optional. Bank details can't be imported: the Payment Desk remembers a vendor's bank account from its first paid bank-transfer Payment Advice.",
    columns: [
      skip,
      { key: "companyName", header: "Company name", width: 32, required: true, example: "Example Supplies Pvt Ltd" },
      { key: "contactPerson", header: "Contact person", width: 22, example: "Ravi Example" },
      { key: "contactPhone", header: "Phone", width: 14, example: "9800000001" },
      { key: "email", header: "Email", width: 28, example: "sales@example.com" },
      { key: "gstin", header: "GSTIN", width: 22, example: EXAMPLE_GSTIN, prompt: "15 characters. The example row shows a made-up one." },
      { key: "address", header: "Address", width: 34, example: "2 Example Street, Pune" },
      { key: "isMsme", header: "MSME", width: 8, list: { values: YES_NO }, strict: true, example: "Yes" },
      { key: "udyamNumber", header: "Udyam number", width: 22, example: "UDYAM-XX-00-0000000 (example)" },
    ],
  },
  {
    name: TAB.authorities,
    title: "Recommending authorities (Payment Desk)",
    note:
      "Who recommends whose Payment Advices, cash vouchers and reimbursements, one row per authority. Authority email: the email the recommendation links are sent to; when it belongs to someone in the Staff tab who can sign in, they can also recommend from inside the ERP. Executive = Yes for a read-only executive authority (sees the executive dashboard, can't reject). Recommends for: the emails of the staff whose requests go to this authority, separated by commas, or Everyone. A person can have at most two authorities: the first row that names them is their usual one, the second is the other choice. Importing again updates the authority with the same name.",
    columns: [
      skip,
      { key: "name", header: "Authority name", width: 24, required: true, example: "Asha Example" },
      { key: "email", header: "Authority email", width: 30, required: true, example: "asha.example@example.com" },
      { key: "isExecutive", header: "Executive", width: 11, list: { values: YES_NO }, strict: true, example: "No" },
      { key: "recommendsFor", header: "Recommends for (emails, or Everyone)", width: 46, required: true, example: EVERYONE, prompt: "Staff emails separated by commas, or Everyone." },
    ],
  },
  {
    name: TAB.hrOnly,
    title: "HR-only employees (people who do NOT use the ERP)",
    note:
      "Only people who do NOT use the ERP (e.g. housekeeping, drivers): everyone in the Staff tab gets an HR Studio record automatically, so don't list them again. Department: a department name or code from the Departments tab, or General. Designation: their job title. Joining date: a date written DD-MM-YYYY, e.g. 01-04-2024 (an Excel date works too). Phone is required by HR Studio. A person is recognised by email, so importing again updates them. HR Studio must have been opened once (by an Admin) before these can be imported.",
    columns: [
      skip,
      { key: "name", header: "Full name", width: 26, required: true, example: "Ramesh Example" },
      { key: "email", header: "Email", width: 30, required: true, example: "ramesh.example@example.com" },
      { key: "phone", header: "Phone", width: 14, required: true, example: "9800000002" },
      { key: "department", header: "Department", width: 18, required: true, list: { tab: TAB.departments, column: "name" }, strict: false, example: "General" },
      { key: "designation", header: "Designation", width: 20, required: true, list: { tab: TAB.designations, column: "name" }, strict: false, example: "Driver" },
      { key: "joiningDate", header: "Joining date", width: 14, required: true, example: new Date(Date.UTC(2024, 3, 1)), prompt: `A date: ${DATE_HINT}.` },
    ],
  },
];

/** Header text without the required mark, lower-cased: how the import recognises a heading. */
export const headerKey = (text: string) => text.replace(/\*/g, "").trim().toLowerCase();
export const headerText = (c: Column) => (c.required ? `${c.header} *` : c.header);

export const README_LINES = [
  "ERPOne onboarding workbook",
  "",
  "Fill in the tabs, then an ERP administrator imports the file (Settings > Users > Import from Excel). Each tab has a 'How to fill this in' note at the top,",
  "the column headings in row 2 (a * means it must be filled in) and ONE grey example row in row 3. Every tab has room for 500 rows (rows 4 to 503) with the dropdowns ready.",
  "",
  "The example row is never imported: a row is left out whenever anything is written in its first column, 'Skip?'.",
  "The example row says 'Example' there, and everything in it is made up (Example Pvt Ltd, Asha Example, example.com). You may delete it, or write Skip in that column to leave any row out for now.",
  "",
  "Dropdowns: Yes / No, roles and forms only accept the listed values. Department codes, branch and designation offer",
  "the names from their own tabs (type several department codes separated by commas). Dates: DD-MM-YYYY, e.g. 01-04-2024.",
  "",
  "The import first checks every row and lists what is wrong (tab, row number, what to fix); nothing is written until",
  "the file has no problems. It can be run again after a fix: rows already imported are updated, never added twice",
  "(departments by code, branches and designations by name, staff and HR-only employees by email, vendors by GSTIN",
  "or company name, authorities by name; approval levels replace that form's levels).",
  "",
  "Order of import: Organisation, Departments, Branches, Designations, Staff, Payment Desk set-up, Vendors,",
  "Recommending authorities, Approval levels, then the Payment Desk / Approvals / HR Studio lists are brought in line,",
  "and finally HR-only employees.",
  "",
  "Sign-in: staff with 'Can sign in' = Yes get a sign-in with a temporary password that nobody sees. After the import,",
  "open Settings > Users and use 'Reset password' for each of them: it shows a temporary password once, to give to the",
  "person; they choose their own when they first sign in.",
  "",
  "In the ERP:    Settings > Users > Import from Excel: upload the file, read the check, then confirm to import.",
  "Administrator: npm run onboarding:import -- path/to/file.xlsx          (check only, writes nothing)",
  "               npm run onboarding:import -- path/to/file.xlsx --apply  (check, then write)",
];
