import { db } from "@/db";
import { unreadNotices } from "@/db/notice-reader";
import { signedInUser } from "@/lib/auth/guard";

/** How many unread notices the signed-in person has, for the bell in the header. Their own only; it needs no module (Issue #125). */
export async function GET() {
  const me = await signedInUser();
  if (!me || me.floor) return Response.json({ error: "Please sign in again." }, { status: 401 });
  return Response.json({ count: await unreadNotices(db, me.id) }, { headers: { "cache-control": "private, no-store" } });
}
