/**
 * The Auto Cluster Development & Research Institute's office as Attendance's geofence, and the one-time step that puts it there on the live
 * site (scripts/vercel-hr-setup.mts runs it while Vercel builds a production version).
 *
 * The place is the one on the Google Maps link the owner shared (Auto Cluster Development & Research Institute, MIDC, Chinchwad,
 * Pimpri-Chinchwad 411019). The pin is read from Google's own map page for that place (18.6386626, 73.8015567) and agrees, within about
 * 11 m, with OpenStreetMap's "Auto Cluster Exhibition Centre" on the same campus (18.6386867, 73.8016644). 300 m is Attendance's default radius:
 * it covers the campus and, with the allowance for a phone's own accuracy (checkin-rules.ts), an indoor reading. HR can change the place and
 * the radius at any time in Attendance > Admin > Settings.
 *
 * seedOfficeIfUnset only ever FILLS AN EMPTY location: when HR (or anyone) has set an office, a later build never overwrites it. Everything
 * else in the settings row (office IPs, rules, reminders...) is left exactly as it is.
 */

import { officeSet, parseSettings, type AttSettings } from "./settings";

export const ACDRI_OFFICE: AttSettings["office"] = {
  name: "Auto Cluster Development & Research Institute, Chinchwad",
  lat: 18.638663,
  lng: 73.801557,
  radiusM: 300,
};

/** The little of a Postgres client this needs (node-postgres' Client and Pool satisfy it), so it can be tested without a server. */
export type SqlClient = { query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

export type OfficeSeed = { seeded: boolean; reason: string };

/**
 * Sets Attendance's office to `office` if none is set yet. Run it inside a transaction: the row is locked (FOR UPDATE) while it is read and
 * written, so two builds at the same moment cannot both decide the office is empty.
 */
export async function seedOfficeIfUnset(client: SqlClient, office: AttSettings["office"] = ACDRI_OFFICE): Promise<OfficeSeed> {
  const json = JSON.stringify(office);
  const found = await client.query(`SELECT value FROM att_settings WHERE key = 'config' FOR UPDATE`);
  if (found.rows.length === 0) {
    await client.query(`INSERT INTO att_settings (key, value) VALUES ('config', jsonb_build_object('office', $1::jsonb)) ON CONFLICT (key) DO NOTHING`, [json]);
    return { seeded: true, reason: "the settings row was missing, so it was created with the office" };
  }
  const current = parseSettings(found.rows[0].value).office;
  if (officeSet(current)) return { seeded: false, reason: `an office is already set (${current.name || "unnamed"}: ${current.lat}, ${current.lng}), so it was left alone` };
  await client.query(`UPDATE att_settings SET value = jsonb_set(coalesce(value, '{}'::jsonb), '{office}', $1::jsonb, true), updated_at = now() WHERE key = 'config'`, [json]);
  return { seeded: true, reason: "the office location was empty, so it was filled in" };
}
