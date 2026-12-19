import { NextResponse } from "next/server";
import { erpLinks } from "@/lib/hr-link/access";

// Two yes/no answers for HR Studio's tab bar (components/hr-link/useErpLinks.ts): may this person open the Attendance admin screens and
// the ERP modules overview, which HR Studio shows in its own frame. Nothing about people or attendance is in the answer. ERP addition.
export async function GET() {
  try {
    return NextResponse.json(await erpLinks(), { headers: { "cache-control": "private, no-store" } });
  } catch {
    return NextResponse.json({ attendanceAdmin: false, hub: false }, { headers: { "cache-control": "private, no-store" } });
  }
}
