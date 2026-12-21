/**
 * The AMC list's filters (MOM: "Maintenance frequency - Place, Machine, Department wise", and the contracts of a vendor with their history).
 * Plain functions, safe in the browser and the tests. The state filter (active, ending soon, ended, cancelled) stays with the list.
 */
export interface AmcFilterRow {
  vendorId: string;
  vendorName: string;
  contractNo: string;
  frequency: string;
  location: string;
  /** The contract's place and the places of the machines it covers, each once (capital letters and spaces ignored). */
  places: string[];
  machineIds: string[];
  deptCodes: string[];
}

export interface AmcFilter {
  /** "" means all of each. */
  vendor: string;
  place: string;
  machine: string;
  frequency: string;
  dept: string;
  find: string;
}

export const NO_AMC_FILTER: AmcFilter = { vendor: "", place: "", machine: "", frequency: "", dept: "", find: "" };

/** A place compared without capital letters and without extra spaces. */
export const placeKey = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** The places of a contract: its own, and those of the machines it covers, each once and in the way it was first written. */
export function placesOf(contractPlace: string, machinePlaces: readonly (string | null | undefined)[]): string[] {
  const seen = new Map<string, string>();
  for (const p of [contractPlace, ...machinePlaces]) {
    const k = placeKey(p);
    if (k && !seen.has(k)) seen.set(k, (p ?? "").replace(/\s+/g, " ").trim());
  }
  return [...seen.values()];
}

/** The distinct places of a list of contracts, sorted. */
export function placeChoices(rows: readonly Pick<AmcFilterRow, "places">[]): string[] {
  const seen = new Map<string, string>();
  for (const r of rows) for (const p of r.places) if (!seen.has(placeKey(p))) seen.set(placeKey(p), p);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** True when the contract passes every filter that is set. */
export function keepAmc(r: AmcFilterRow, f: AmcFilter): boolean {
  if (f.vendor && r.vendorId !== f.vendor) return false;
  if (f.place && !r.places.some((p) => placeKey(p) === placeKey(f.place))) return false;
  if (f.machine && !r.machineIds.includes(f.machine)) return false;
  if (f.frequency && r.frequency !== f.frequency) return false;
  if (f.dept && !r.deptCodes.includes(f.dept)) return false;
  const q = f.find.trim().toLowerCase();
  if (q && !`${r.vendorName} ${r.contractNo} ${r.location}`.toLowerCase().includes(q)) return false;
  return true;
}
