import { describe, expect, it } from "vitest";
import { waitingFirst } from "./waiting-first";

const done = (x: string) => x.startsWith("d");
describe("the lists of the Lab work page", () => {
  it("waiting items come first and are never cut; ten finished ones show until all are asked for", () => {
    const items = ["d1", "w1", ...Array.from({ length: 11 }, (_, i) => `d${i + 2}`), "w2"];
    const some = waitingFirst(items, done, false);
    expect(some.shown.slice(0, 3)).toEqual(["w1", "w2", "d1"]);
    expect([some.waiting.length, some.shown.length, some.hidden]).toEqual([2, 12, 2]);
    const all = waitingFirst(items, done, true);
    expect([all.shown.length, all.hidden]).toEqual([14, 0]);
  });
  it("exactly ten finished: nothing is hidden", () => {
    expect(waitingFirst(Array.from({ length: 10 }, () => "d"), done, false).hidden).toBe(0);
  });
});
