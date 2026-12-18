import { NextResponse } from "next/server";
import { erpLinks } from "@/lib/hr-link/access";

// Three yes/no answers for HR Studio's tab bar (components/hr-link/useErpLinks.ts): may this person open the Recruitment module, the
// Attendance admin screens and the ERP modules overview, which HR Studio shows in its own frame. Nothing about people, jobs or attendance is in the answer. ERP addition.
export async function GET() {
  try {
    return NextResponse.json(await erpLinks(), { headers: { "cache-control": "private, no-store" } });
  } catch {
    return NextResponse.json({ recruitment: false, attendanceAdmin: false, hub: false }, { headers: { "cache-control": "private, no-store" } });
  }
}
