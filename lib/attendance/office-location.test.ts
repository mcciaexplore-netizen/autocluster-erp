/**
 * Attendance's geofence set from a Google Maps place: reading coordinates out of what HR paste (office-location.ts) and the Auto Cluster
 * campus as the office (office-seed.ts): inside the radius is "in office", outside is "remote". Run: npx vitest run --project unit lib/attendance/office-location
 */
import { describe, expect, it } from "vitest";
import { distanceMeters, punchPlace, withinGeofence } from "./checkin-rules";
import { mapsUrl, parseMapsLocation } from "./office-location";
import { ACDRI_OFFICE } from "./office-seed";
import { DEFAULT_SETTINGS, officeSet, parseSettings } from "./settings";

describe("att office location: reading a pasted Google Maps address or coordinates", () => {
  const pin = { lat: 18.6386626, lng: 73.8015567 };

  it("reads the pin of a place link (!3d..!4d..) before the map's centre (@..)", () => {
    const url = "https://www.google.com/maps/place/Auto+Cluster/@18.64,73.8,17z/data=!3m1!4b1!4m6!3m5!1s0x3bc2b85bffffffff:0x527d1bd3a13117cc!8m2!3d18.6386626!4d73.8015567!16s%2Fg%2F123";
    expect(parseMapsLocation(url)).toEqual(pin);
  });

  it("reads the map centre of a link without a pin", () => {
    expect(parseMapsLocation("https://www.google.com/maps/@18.6386626,73.8015567,17z")).toEqual(pin);
  });

  it("reads q=, ll= and center= (also percent-encoded: %2C is the comma)", () => {
    expect(parseMapsLocation("https://www.google.com/maps?q=18.6386626,73.8015567")).toEqual(pin);
    expect(parseMapsLocation("https://maps.google.com/?ll=18.6386626%2C73.8015567&z=15")).toEqual(pin);
    expect(parseMapsLocation("https://www.google.com/maps/embed?pb=x&center=18.6386626%2C73.8015567")).toEqual(pin);
  });

  it("reads the pair Google Maps shows on right-click, with or without brackets and spaces", () => {
    expect(parseMapsLocation("18.6386626, 73.8015567")).toEqual(pin);
    expect(parseMapsLocation(" 18.6386626,73.8015567 ")).toEqual(pin);
    expect(parseMapsLocation("(18.6386626, 73.8015567)")).toEqual(pin);
    expect(parseMapsLocation("-33.8688, 151.2093")).toEqual({ lat: -33.8688, lng: 151.2093 });
  });

  it("reads nothing from a short link (it has no coordinates), a place name, nothing, 0 0, or values out of range", () => {
    expect(parseMapsLocation("https://maps.app.goo.gl/BWY5SrrPST13npZp8?g_st=iw")).toBeNull();
    expect(parseMapsLocation("Auto Cluster Development & Research Institute, Chinchwad")).toBeNull();
    expect(parseMapsLocation("")).toBeNull();
    expect(parseMapsLocation("0, 0")).toBeNull();
    expect(parseMapsLocation("91.5, 73.8")).toBeNull();
    expect(parseMapsLocation("18.6, 181.2")).toBeNull();
    expect(parseMapsLocation("18.6386626")).toBeNull();
    expect(parseMapsLocation(undefined as unknown as string)).toBeNull();
  });

  it("builds the Google Maps address that 'Check on Google Maps' opens", () => {
    expect(mapsUrl(pin)).toBe("https://www.google.com/maps?q=18.6386626,73.8015567");
  });
});

describe("att office location: the Auto Cluster campus as the geofence", () => {
  const settings = { ...DEFAULT_SETTINGS, office: ACDRI_OFFICE };
  /** A point `m` metres due north of the office. */
  const north = (m: number) => ({ lat: ACDRI_OFFICE.lat + m / 111_320, lng: ACDRI_OFFICE.lng });

  it("is a real location, set, with Attendance's default 300 m radius, and survives being stored and read back", () => {
    expect(officeSet(ACDRI_OFFICE)).toBe(true);
    expect(ACDRI_OFFICE.radiusM).toBe(300);
    expect(ACDRI_OFFICE.name).toMatch(/Auto Cluster/);
    expect(parseSettings(JSON.parse(JSON.stringify({ office: ACDRI_OFFICE }))).office).toEqual(ACDRI_OFFICE);
  });

  it("is the place on the shared Maps link: within 25 m of the pin Google gives for it", () => {
    expect(distanceMeters(ACDRI_OFFICE, { lat: 18.6386626, lng: 73.8015567 })).toBeLessThan(25);
  });

  it("is where OpenStreetMap puts the Auto Cluster Exhibition Centre, and not at the Pune map's default centre 11 km away", () => {
    expect(distanceMeters(ACDRI_OFFICE, { lat: 18.6386867, lng: 73.8016644 })).toBeLessThan(25);
    expect(distanceMeters(ACDRI_OFFICE, { lat: 18.5368576, lng: 73.8295808 })).toBeGreaterThan(10_000);
  });

  it("places a phone at the office, and 250 m away, in the office; 600 m away is remote", () => {
    for (const [m, place] of [[0, "in_office"], [250, "in_office"], [600, "remote"]] as const) {
      const p = { ...north(m), accuracy: 20 };
      expect(withinGeofence(p, ACDRI_OFFICE)).toBe(m <= 300);
      expect(punchPlace({ ip: null, position: p, settings })).toMatchObject({ ok: true, place });
    }
  });

  it("does not put someone in the office from the other side of Pune", () => {
    expect(punchPlace({ ip: null, position: { lat: 18.5368576, lng: 73.8295808, accuracy: 15 }, settings })).toMatchObject({ ok: true, place: "remote" });
  });
});
