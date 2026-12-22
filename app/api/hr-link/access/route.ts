import { NextResponse } from "next/server";
import { erpLinks } from "@/lib/hr-link/access";

// Yes/no answers for HR Studio's tab bar (components/hr-link/useErpLinks.ts): may this person open the Attendance admin screens, the ERP
// modules overview and Recruitment, which HR Studio shows in its own frame; and, for Recruitment's people, how many openings are open.
// Nothing about people, applicants or attendance is in the answer. ERP addition.
export async function GET() {
  try {
    return NextResponse.json(await erpLinks(), { headers: { "cache-control": "private, no-store" } });
  } catch {
    return NextResponse.json({ attendanceAdmin: false, hub: false, recruitment: false, openPositions: null }, { headers: { "cache-control": "private, no-store" } });
  }
}
