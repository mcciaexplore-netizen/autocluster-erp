/**
 * A hall's uploaded photo. GET shows it (to anyone who may see Venues), POST replaces it and DELETE removes it
 * (venues.availability). The photo is kept in the database (venue_hall_images), so this needs no file-storage set-up.
 * Without an upload a hall shows the website's photo for it, if there is one (lib/venues/hall-photos.ts).
 */
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { venueHallImages, venueHalls } from "@/db/schema";
import { logActivity } from "@/lib/activity";
import { routeAllow } from "@/lib/auth/guard";
import { HALL_IMAGE_MAX_BYTES, sniffImage } from "@/lib/venues/hall-photos";

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(_request: Request, ctx: RouteContext<"/api/venues/halls/[id]/image">) {
  const gate = await routeAllow("venues.view");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return new Response("This photo could not be found.", { status: 404 });
  const [img] = await db.select().from(venueHallImages).where(eq(venueHallImages.hallId, id));
  if (!img) return new Response("This photo could not be found.", { status: 404 });
  return new Response(new Uint8Array(img.bytes), {
    headers: {
      "Content-Type": img.mime,
      "Content-Length": String(img.bytes.length),
      // The address carries a version (?v=), so a changed photo is a new address.
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(request: Request, ctx: RouteContext<"/api/venues/halls/[id]/image">) {
  const gate = await routeAllow("venues.availability");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return Response.json({ error: "That hall could not be found. Please reload the page." }, { status: 404 });
  const [hall] = await db.select({ name: venueHalls.name }).from(venueHalls).where(eq(venueHalls.id, id));
  if (!hall) return Response.json({ error: "That hall could not be found. Please reload the page." }, { status: 404 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.size) return Response.json({ error: "Please choose a photo first." }, { status: 400 });
  if (file.size > HALL_IMAGE_MAX_BYTES) return Response.json({ error: "This photo is too large. Please choose one under 3 MB." }, { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffImage(bytes);
  if (!mime) return Response.json({ error: "Please choose a JPG, PNG or WebP photo." }, { status: 415 });

  const now = new Date();
  await db
    .insert(venueHallImages)
    .values({ hallId: id, mime, bytes: Buffer.from(bytes), updatedAt: now })
    .onConflictDoUpdate({ target: venueHallImages.hallId, set: { mime, bytes: Buffer.from(bytes), updatedAt: now } });
  const url = `/api/venues/halls/${id}/image?v=${now.getTime()}`;
  await db.update(venueHalls).set({ imageUrl: url, updatedAt: now }).where(eq(venueHalls.id, id));
  await logActivity({ area: "Venues", action: "changed", summary: `Changed the photo of ${hall.name}`, entityType: "venue_hall", entityId: id });
  revalidatePath("/venues", "layout");
  return Response.json({ ok: true, url });
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/venues/halls/[id]/image">) {
  const gate = await routeAllow("venues.availability");
  if (gate.denied) return gate.denied;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return Response.json({ error: "That hall could not be found. Please reload the page." }, { status: 404 });
  const [hall] = await db.select({ name: venueHalls.name }).from(venueHalls).where(eq(venueHalls.id, id));
  if (!hall) return Response.json({ error: "That hall could not be found. Please reload the page." }, { status: 404 });
  await db.delete(venueHallImages).where(eq(venueHallImages.hallId, id));
  await db.update(venueHalls).set({ imageUrl: null, updatedAt: new Date() }).where(eq(venueHalls.id, id));
  await logActivity({ area: "Venues", action: "changed", summary: `Removed the uploaded photo of ${hall.name}`, entityType: "venue_hall", entityId: id });
  revalidatePath("/venues", "layout");
  return Response.json({ ok: true });
}
