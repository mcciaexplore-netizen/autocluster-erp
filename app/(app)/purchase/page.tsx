import { redirect } from "next/navigation";

/** Reads who is signed in (the layout stops with forbidden() when they may not see Purchase), so it blocks on the server. */
export const instant = false;

export default function PurchasePage() {
  redirect("/purchase/requests");
}
