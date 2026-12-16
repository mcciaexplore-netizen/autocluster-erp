/**
 * Hall photos (no database). The website shows a photo for each hall it lets visitors book; the same photos
 * are kept in public/venues so the back office can show them too. A photo uploaded in Venues > Halls
 * (venue_halls.image_url) always wins over these.
 */

/** The website's photo for each hall (autoclusterpune.org/images/venues). Meeting rooms use the seminar hall's photo, as the website does. */
export const HALL_PHOTO_BY_SLUG: Record<string, string> = {
  "exhibition-centre": "/venues/exhibition-centre-hall.jpg",
  "exhibition-hall-a": "/venues/exhibition-centre-hall.jpg",
  "exhibition-hall-b": "/venues/exhibition-centre-hall.jpg",
  auditorium: "/venues/auditorium.jpg",
  "training-seminar-hall": "/venues/training-seminar-hall.jpg",
  "meeting-room-1": "/venues/training-seminar-hall.jpg",
  "meeting-room-2": "/venues/training-seminar-hall.jpg",
};

/** The photo to show for a hall: its own upload, else the website's photo, else none. */
export const hallPhoto = (slug: string, imageUrl: string | null | undefined): string | null => imageUrl || HALL_PHOTO_BY_SLUG[slug] || null;

/** What an upload may be. The browser shrinks big photos first (lib/venues/shrink-image.ts), so this is a safety limit. */
export const HALL_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
export const HALL_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type HallImageType = (typeof HALL_IMAGE_TYPES)[number];

/** The real type of an image from its first bytes (the file name and the browser's claim are not trusted). */
export function sniffImage(b: Uint8Array): HallImageType | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 7 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length > 11 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}
