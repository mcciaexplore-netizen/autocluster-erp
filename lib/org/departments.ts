/**
 * ACDRI's departments (Foundation). Plain data, used by the demo seed and by the SQL file db/manual/2026-12-foundation.sql
 * (scripts/gen-foundation-sql.ts writes that file from this list; lib/org/foundation-sql.test.ts checks they agree).
 *
 * Labs (RPT, PPF, Design, RPL, ENV, EV) offer tests and services; the others are office departments. There is no MET department:
 * CMM work is outsourced. Which person heads each department (and the AGM and MD) is assigned in Settings > Organisation, never here.
 *
 * `sameAs` names an older demo office department that already means the same (ADM = Admin, FIN = Accounts, HRD = HR): where it
 * exists, the new one is not added next to it.
 */
export interface DepartmentSeed {
  code: string;
  name: string;
  description: string;
  sortOrder: number;
  isLab: boolean;
  sameAs?: string;
}

export const ACDRI_DEPARTMENTS: DepartmentSeed[] = [
  { code: "RPT", name: "Rapid Prototyping", description: "3D printing", sortOrder: 1, isLab: true },
  { code: "PPF", name: "Prototype Production Facility", description: "CNC machining and prototype production", sortOrder: 2, isLab: true },
  { code: "DES", name: "Design", description: "Product and tool design", sortOrder: 7, isLab: true },
  { code: "RPL", name: "Rubber & Polymer Lab", description: "Rubber and polymer testing", sortOrder: 4, isLab: true },
  { code: "ENV", name: "Environmental Testing", description: "Environmental test chambers", sortOrder: 3, isLab: true },
  { code: "EV", name: "Battery & Cell Testing", description: "EV battery packs, modules and cells", sortOrder: 6, isLab: true },
  { code: "BDCO", name: "Business Development & Commercial Operations", description: "Enquiries, quotations and sales orders", sortOrder: 30, isLab: false },
  { code: "ACC", name: "Accounts", description: "Accounts and finance", sortOrder: 31, isLab: false, sameAs: "FIN" },
  { code: "IT", name: "IT", description: "Information technology", sortOrder: 32, isLab: false },
  { code: "PSM", name: "Purchase / Store / Maintenance", description: "Buying, stores and maintenance", sortOrder: 33, isLab: false },
  { code: "HR", name: "HR", description: "People and HR", sortOrder: 34, isLab: false, sameAs: "HRD" },
  { code: "ADMIN", name: "Admin", description: "Office administration, halls and facilities", sortOrder: 35, isLab: false, sameAs: "ADM" },
  { code: "SKILL", name: "Skill Development", description: "Training programmes", sortOrder: 36, isLab: false },
  { code: "INC", name: "Incubation", description: "Incubation of start-ups", sortOrder: 37, isLab: false },
];

/** Codes of the departments ACDRI does not have any more or never had. The Foundation never adds these. */
export const NOT_AN_ACDRI_DEPARTMENT = ["MET", "CMM"];
