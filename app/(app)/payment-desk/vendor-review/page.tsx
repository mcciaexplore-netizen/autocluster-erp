import { redirect } from "next/navigation";

/**
 * Vendor Review was merged into Vendor Addition Requests as its "Historical Review" tab (the original did
 * the same). The address is kept as a redirect, not removed, so bookmarks and old links land somewhere
 * real. The page it goes to checks the person's permission.
 */
export const instant = false;

export default function VendorReviewRedirectPage() {
  redirect("/payment-desk/vendor-requests?tab=review");
}
