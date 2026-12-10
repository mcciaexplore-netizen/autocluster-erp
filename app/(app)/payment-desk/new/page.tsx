import { redirect } from "next/navigation";

/** "New request" is the Payment Desk's front page, where the person picks what to submit. */
export default function NewRequestPage() {
  redirect("/payment-desk");
}
