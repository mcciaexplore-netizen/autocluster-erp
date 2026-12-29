import { money } from "@/lib/format";

/**
 * Whole paise as rupees, in the Indian style (1,25,000.00). A plain function in a file of its own: the Admin pages that run on the server and the
 * ones that run in the browser both use it (a function kept in a "use client" file cannot be called from the server).
 */
export const rupees = (paise: number | null) => (paise == null ? "—" : money(paise / 100));
