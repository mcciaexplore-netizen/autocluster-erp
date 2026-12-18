/**
 * Reading an office location from what HR paste into Attendance > Settings: a Google Maps link that carries coordinates, or the
 * "latitude, longitude" pair Google Maps shows when you right-click a place. Pure (no server, no browser), so the Settings form and the
 * unit tests share it.
 *
 * A short link (maps.app.goo.gl/...) carries NO coordinates: it only redirects, and a browser cannot follow that redirect from here. Those
 * are not read; the Settings form tells HR to open the link and paste the address from the address bar instead.
 */

export type LatLng = { lat: number; lng: number };

const NUM = "-?\\d{1,3}(?:\\.\\d+)?";
const PAIR = `(${NUM})\\s*,\\s*(${NUM})`;

const point = (lat: string, lng: string): LatLng | null => {
  const p = { lat: Number(lat), lng: Number(lng) };
  // 0, 0 is Attendance's "not set" value (officeSet), so it is never a location.
  return Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0) ? p : null;
};

/**
 * The coordinates in a pasted Google Maps address or "lat, lng" pair, or null when there are none. When a link has several, the pin
 * (!3d..!4d.., the place itself) wins over the map's centre (@lat,lng), which wins over the search text (q=, ll=, center=).
 */
export function parseMapsLocation(input: string): LatLng | null {
  let s = String(input ?? "").trim();
  if (!s || s.length > 4000) return null;
  try {
    s = decodeURIComponent(s);
  } catch {
    /* not percent-encoded text: read it as it is */
  }
  const pin = s.match(new RegExp(`!3d(${NUM})!4d(${NUM})`));
  if (pin) return point(pin[1], pin[2]);
  const centre = s.match(new RegExp(`@${PAIR}`));
  if (centre) return point(centre[1], centre[2]);
  const query = s.match(new RegExp(`[?&](?:q|ll|center|query|destination|daddr)=\\s*${PAIR}`));
  if (query) return point(query[1], query[2]);
  const bare = s.match(new RegExp(`^\\(?\\s*${PAIR}\\s*\\)?$`));
  return bare ? point(bare[1], bare[2]) : null;
}

/** Google Maps' own address for a point (what "Check on a map" opens). */
export const mapsUrl = (p: LatLng) => `https://www.google.com/maps?q=${p.lat},${p.lng}`;
