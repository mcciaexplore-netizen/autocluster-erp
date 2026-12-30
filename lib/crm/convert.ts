/** "Convert to customer": what the enquiry fills in on the customer form. Pure. */
import { MOBILE_REGEX, stateByCode } from "@/lib/india";
import type { CustomerDetailsInput } from "@/lib/validation/customer";
import { normalizeMobile } from "./contact";

export interface LeadForConvert {
  companyName: string;
  contactName: string;
  designation: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  category: "OEM" | "TIER1" | "TIER2" | "MSME" | null;
  isMcciaMember: boolean | null;
  mcciaMembershipId: string | null;
}

/** What the CRM's company record adds: its address, state, GST and PAN. */
export interface CompanyForConvert {
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  stateCode: string | null;
  pincode: string | null;
  gstRegistered: boolean | null;
  gstin: string | null;
  pan: string | null;
  udyamNo: string | null;
}

export function customerPrefillFromCompany(c: CompanyForConvert): Partial<CustomerDetailsInput> {
  const gstin = c.gstRegistered === false ? "" : (c.gstin ?? "");
  const state = stateByCode(c.stateCode) ?? stateByCode(gstin.slice(0, 2));
  return {
    addressLine1: c.addressLine1 ?? "",
    addressLine2: c.addressLine2 ?? "",
    city: c.city ?? "",
    pincode: c.pincode ?? "",
    stateCode: state?.code ?? "",
    gstin,
    ...(c.gstRegistered === false ? { notGstRegistered: true } : {}),
    pan: c.pan || (gstin.length === 15 ? gstin.slice(2, 12) : ""),
    udyamNo: c.udyamNo ?? "",
  };
}

/** The first list wins; a later one only fills what is still empty. "Not registered under GST" is never set beside a GST number. */
export function mergeDetails(...lists: Partial<CustomerDetailsInput>[]): Partial<CustomerDetailsInput> {
  const out: Record<string, unknown> = {};
  for (const l of lists) for (const [k, v] of Object.entries(l)) if (v !== "" && v != null && (out[k] === undefined || out[k] === "")) out[k] = v;
  if (out.gstin) out.notGstRegistered = false;
  return out as Partial<CustomerDetailsInput>;
}

export function customerPrefillFromLead(l: LeadForConvert): Partial<CustomerDetailsInput> {
  const phone = normalizeMobile(l.phone);
  return {
    companyName: l.companyName,
    pocName: l.contactName,
    pocDesignation: l.designation ?? "",
    pocPhone: phone && MOBILE_REGEX.test(phone) ? phone : "",
    pocEmail: l.email ?? "",
    city: l.city ?? "",
    ...(l.category ? { category: l.category } : {}),
    ...(l.isMcciaMember != null ? { isMcciaMember: l.isMcciaMember ? ("yes" as const) : ("no" as const) } : {}),
    mcciaMembershipId: l.isMcciaMember ? (l.mcciaMembershipId ?? "") : "",
  };
}
