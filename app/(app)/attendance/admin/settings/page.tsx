import { redirect } from "next/navigation";

/** It only sends the person on, so there is nothing to validate for instant navigation. */
export const instant = false;
export const metadata = { title: "Settings · Attendance Admin" };

/** The Attendance set-up moved to Settings > Attendance (setup lives in Settings, one tab per module). Old links and bookmarks land there. */
export default async function AdminSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const y = Number(Array.isArray(sp.year) ? sp.year[0] : sp.year);
  redirect(Number.isInteger(y) ? `/settings/attendance?year=${y}` : "/settings/attendance");
}
