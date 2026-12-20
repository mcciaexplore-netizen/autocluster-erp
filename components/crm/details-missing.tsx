import { AlertTriangle } from "lucide-react";
import { detailsMissingText, missingContactDetails, missingDetails, type DetailsToCheck } from "@/lib/crm/details-missing";
import { cn } from "@/lib/utils";

/**
 * A small amber marker on enquiries that are missing a mobile number, an email address or a department (website and imported
 * enquiries can be saved without them). Shows nothing when the enquiry is complete. `long` writes out what is missing.
 */
export function DetailsMissing({ lead, long = false, className }: { lead: DetailsToCheck; long?: boolean; className?: string }) {
  const missing = missingDetails(lead);
  if (!missing.length) return null;
  const text = detailsMissingText(missing);
  return (
    <span
      title={text}
      className={cn("inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800", className)}
    >
      <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
      {long ? text : "Details missing"}
      {long ? null : <span className="sr-only"> ({text})</span>}
    </span>
  );
}

/** The same marker on a contact person who has no mobile number or no email address. */
export function ContactDetailsMissing({ contact, className }: { contact: Parameters<typeof missingContactDetails>[0]; className?: string }) {
  const missing = missingContactDetails(contact);
  if (!missing.length) return null;
  const text = detailsMissingText(missing);
  return (
    <span title={text} className={cn("inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800", className)}>
      <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
      {text}
    </span>
  );
}
