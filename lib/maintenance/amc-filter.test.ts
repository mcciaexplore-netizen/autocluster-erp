import { describe, expect, it } from "vitest";
import { keepAmc, NO_AMC_FILTER, placeChoices, placeKey, placesOf, type AmcFilterRow } from "./amc-filter";

const row = (over: Partial<AmcFilterRow> = {}): AmcFilterRow => ({
  vendorId: "v1", vendorName: "Demo Cooling Services", contractNo: "AMC-1", frequency: "QUARTERLY", location: "Main building",
  places: ["Main building", "Workshop"], machineIds: ["m1", "m2"], deptCodes: ["ENV", "PPF"], ...over,
});

describe("AMC list filters", () => {
  it("no filter keeps everything", () => {
    expect(keepAmc(row(), NO_AMC_FILTER)).toBe(true);
  });

  it("each filter narrows the list on its own", () => {
    expect(keepAmc(row(), { ...NO_AMC_FILTER, vendor: "v1" })).toBe(true);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, vendor: "v2" })).toBe(false);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, machine: "m2" })).toBe(true);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, machine: "m9" })).toBe(false);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, frequency: "QUARTERLY" })).toBe(true);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, frequency: "YEARLY" })).toBe(false);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, dept: "PPF" })).toBe(true);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, dept: "LAB" })).toBe(false);
  });

  it("a place matches the contract's place or the place of a machine it covers, ignoring capitals and spaces", () => {
    expect(keepAmc(row(), { ...NO_AMC_FILTER, place: "workshop" })).toBe(true);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, place: "  MAIN   building " })).toBe(true);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, place: "Annexe" })).toBe(false);
  });

  it("the filters work together, and the search box still looks in vendor, contract number and place", () => {
    expect(keepAmc(row(), { ...NO_AMC_FILTER, vendor: "v1", frequency: "QUARTERLY", dept: "ENV", place: "Workshop" })).toBe(true);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, vendor: "v1", frequency: "YEARLY" })).toBe(false);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, find: "cooling" })).toBe(true);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, find: "amc-1" })).toBe(true);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, find: "main bui" })).toBe(true);
    expect(keepAmc(row(), { ...NO_AMC_FILTER, find: "nothing like this" })).toBe(false);
  });

  it("places: the contract's own and its machines', each once, as first written", () => {
    expect(placesOf("Main building", ["main  Building", "Workshop", "", null, "workshop"])).toEqual(["Main building", "Workshop"]);
    expect(placesOf("", [undefined, "  "])).toEqual([]);
    expect(placeKey("  A   B ")).toBe("a b");
    expect(placeChoices([{ places: ["Workshop", "Main building"] }, { places: ["main building", "Annexe"] }])).toEqual(["Annexe", "Main building", "Workshop"]);
  });
});
