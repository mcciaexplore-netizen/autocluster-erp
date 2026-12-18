/**
 * Importing the vendor master from Excel / CSV: the columns, and checking each row in plain words.
 * Pure (no database, no Excel library). Replaces the original's one-off MCCIA import script.
 *
 * The same rules as the vendor form (GSTIN, phone, email). A vendor that is already in the master
 * (same GSTIN, else the same company name) is updated with the cells that are filled in; blank
 * cells leave what is stored untouched. Nothing is ever deleted. The save is all-or-nothing.
 */
import { GSTIN_RE, PHONE_RE, nameKey } from "../masters/validation";
import { parseYesNo } from "./staff";
import type { ImportColumn, RawRow } from "./table";

export const VENDOR_COLUMNS = [
  { key: "companyName", header: "Company name", required: true, width: 34, example: "Example Supplies Pvt Ltd", aliases: ["vendor", "vendorname", "partyname", "party", "name", "company"] },
  { key: "contactPerson", header: "Contact person", required: false, width: 22, example: "Example Contact", aliases: ["contact"] },
  { key: "contactPhone", header: "Contact phone", required: false, width: 16, example: "9800000000", aliases: ["phone", "mobile", "mobileno", "phoneno", "contactnumber"] },
  { key: "address", header: "Address", required: false, width: 40, example: "1 Example Road, Pune", aliases: ["vendoraddress"] },
  { key: "email", header: "Email", required: false, width: 28, example: "accounts@example-supplies.example", aliases: ["emailid", "emailaddress", "mail"] },
  { key: "gstin", header: "GSTIN", required: false, width: 20, example: "", aliases: ["gst", "gstno", "gstnumber"] },
  { key: "udyamNumber", header: "Udyam / MSME No.", required: false, width: 22, example: "", aliases: ["udyam", "udyamno", "udyamnumber", "msmeno", "msmenumber"] },
  { key: "isMsme", header: "MSME (Yes/No)", required: false, width: 14, example: "No", aliases: ["msme", "ismsme"] },
  { key: "active", header: "Active (Yes/No)", required: false, width: 14, example: "Yes", aliases: ["isactive", "status"] },
] as const satisfies readonly ImportColumn[];

export type VendorKey = (typeof VENDOR_COLUMNS)[number]["key"];
export type VendorRawRow = RawRow<VendorKey>;
export const MAX_VENDOR_IMPORT_ROWS = 2000;

export interface VendorImportExisting {
  id: string;
  companyName: string;
  gstin: string | null;
}

/** What the writer needs for one row. `undefined` = leave as it is (a new vendor gets the default). */
export interface VendorImportInput {
  rowNo: number;
  existingId: string | null;
  companyName: string;
  contactPerson?: string;
  contactPhone?: string;
  address?: string;
  email?: string;
  gstin?: string;
  udyamNumber?: string;
  isMsme?: boolean;
  isActive?: boolean;
}

export interface CheckedVendorRow {
  rowNo: number;
  raw: VendorRawRow;
  input: VendorImportInput | null;
  action: "add" | "update" | null;
  problems: string[];
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v: string | undefined) => {
  const t = (v ?? "").trim().replace(/\s+/g, " ");
  return t || null;
};

/** A row the template's example came from, left in by mistake: skipped. */
export function isVendorExampleRow(raw: VendorRawRow): boolean {
  return (raw.companyName ?? "").trim() === VENDOR_COLUMNS[0].example && (raw.email ?? "").trim().toLowerCase() === VENDOR_COLUMNS[4].example;
}

/** Checks every row against the vendors already in the master. Every problem is a full sentence starting "Row N:". */
export function checkVendorRows(rows: { rowNo: number; raw: VendorRawRow }[], existing: VendorImportExisting[]): CheckedVendorRow[] {
  const byGstin = new Map<string, VendorImportExisting[]>();
  const byName = new Map<string, VendorImportExisting[]>();
  for (const e of existing) {
    if (e.gstin) byGstin.set(e.gstin.toUpperCase(), [...(byGstin.get(e.gstin.toUpperCase()) ?? []), e]);
    byName.set(nameKey(e.companyName), [...(byName.get(nameKey(e.companyName)) ?? []), e]);
  }
  const firstSeen = new Map<string, number>();

  return rows.map(({ rowNo, raw }) => {
    const p: string[] = [];
    const bad = (msg: string) => p.push(`Row ${rowNo}: ${msg}`);
    const v = (k: VendorKey) => clean(raw[k]);

    const companyName = v("companyName");
    if (!companyName) bad("the company name is missing.");
    else if (companyName.length > 200) bad("the company name is too long (keep it under 200 characters).");

    const phone = v("contactPhone");
    if (phone && !PHONE_RE.test(phone)) bad(`phone “${phone}” should be a 10-digit number, optionally starting with +91.`);
    const email = v("email");
    if (email && !EMAIL_RE.test(email)) bad(`email “${email}” doesn't look right, e.g. accounts@company.com.`);
    const gstinText = v("gstin");
    const gstin = gstinText?.toUpperCase() ?? null;
    if (gstin && !GSTIN_RE.test(gstin)) bad(`GSTIN “${gstinText}” should be 15 letters and digits in the GST format.`);

    const msmeText = v("isMsme");
    const isMsme = parseYesNo(msmeText);
    if (msmeText && isMsme === null) bad(`MSME should be Yes or No (it says “${msmeText}”).`);
    const activeText = v("active");
    const active = parseYesNo(activeText);
    if (activeText && active === null) bad(`Active should be Yes or No (it says “${activeText}”).`);

    // Is this vendor already in the master?
    let match: VendorImportExisting | null = null;
    if (companyName) {
      if (gstin && GSTIN_RE.test(gstin)) {
        const hit = byGstin.get(gstin) ?? [];
        if (hit.length === 1) match = hit[0];
        else if (hit.length > 1) bad(`more than one vendor in the master has the GSTIN ${gstin}. Fix that in Vendors first.`);
      }
      if (!match && !p.length) {
        const sameName = byName.get(nameKey(companyName)) ?? [];
        // The same trade name with a different GSTIN is a different registration: a new vendor.
        const usable = sameName.filter((e) => !gstin || !e.gstin || e.gstin.toUpperCase() === gstin);
        if (usable.length === 1) match = usable[0];
        else if (usable.length > 1) bad(`${usable.length} vendors in the master are called “${companyName}”. Add the GSTIN to this row so it can tell which one it is.`);
      }
    }

    // The same vendor twice in the file.
    if (companyName) {
      const key = match ? match.id : gstin ? `gstin:${gstin}` : `name:${nameKey(companyName)}`;
      const seen = firstSeen.get(key);
      if (seen !== undefined) bad(`“${companyName}” is already on row ${seen}. Each vendor should appear once.`);
      else firstSeen.set(key, rowNo);
    }

    const input: VendorImportInput | null =
      p.length || !companyName
        ? null
        : {
            rowNo,
            existingId: match?.id ?? null,
            companyName,
            ...(v("contactPerson") ? { contactPerson: v("contactPerson")! } : {}),
            ...(phone ? { contactPhone: phone } : {}),
            ...(v("address") ? { address: v("address")! } : {}),
            ...(email ? { email } : {}),
            ...(gstin ? { gstin } : {}),
            ...(v("udyamNumber") ? { udyamNumber: v("udyamNumber")! } : {}),
            ...(isMsme !== null ? { isMsme } : {}),
            ...(active !== null ? { isActive: active } : {}),
          };
    return { rowNo, raw, input, action: match ? "update" : "add", problems: p };
  });
}
