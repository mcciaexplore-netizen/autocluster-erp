import { describe, expect, it } from "vitest";
import { attendedEnough, averages, daysOf, fillCertificate, parseQuestions, shownStatus } from "./rules";

describe("Skill Development rules", () => {
  it("lists every day of a programme, over a month's end", () => {
    expect(daysOf("2027-01-30", "2027-02-02")).toEqual(["2027-01-30", "2027-01-31", "2027-02-01", "2027-02-02"]);
    expect(daysOf("2027-01-30", "2027-01-30")).toEqual(["2027-01-30"]);
  });
  it("asks for one day at least, and for the share set in Settings", () => {
    expect(attendedEnough(0, 4, 0)).toBe(false);
    expect(attendedEnough(1, 4, 0)).toBe(true);
    expect(attendedEnough(2, 4, 75)).toBe(false);
    expect(attendedEnough(3, 4, 75)).toBe(true);
  });
  it("averages each question to one decimal", () => {
    expect(averages([{ answers: [{ question: "Content", score: 5 }] }, { answers: [{ question: "Content", score: 4 }] }, { answers: [{ question: "Content", score: 4 }, { question: "Trainer", score: 3 }] }])).toEqual([
      { question: "Content", average: 4.3, count: 3 },
      { question: "Trainer", average: 3, count: 1 },
    ]);
  });
  it("fills the certificate's words, and never treats a name as a placeholder", () => {
    expect(fillCertificate("{name} attended {programme} {dates}.", { name: "Demo {dates}", programme: "Demo CAD", dates: "on 1 Jan 2027" })).toBe("Demo {dates} attended Demo CAD on 1 Jan 2027.");
  });
  it("reads the feedback questions one on each line", () => {
    expect(parseQuestions(" Content \n\nTrainer")).toEqual({ ok: true, questions: ["Content", "Trainer"] });
    expect(parseQuestions("\n").ok).toBe(false);
    expect(parseQuestions("Content\ncontent").ok).toBe(false);
  });
  it("shows an approved programme as finished only after its last day", () => {
    expect(shownStatus({ status: "OPEN", endsOn: "2027-01-05" }, "2027-01-05")).toBe("OPEN");
    expect(shownStatus({ status: "OPEN", endsOn: "2027-01-05" }, "2027-01-06")).toBe("FINISHED");
    expect(shownStatus({ status: "DRAFT", endsOn: "2027-01-05" }, "2027-01-06")).toBe("DRAFT");
  });
});
