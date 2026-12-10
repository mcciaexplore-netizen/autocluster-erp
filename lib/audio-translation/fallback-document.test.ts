/** The original app's test/fallback-document.test.js, run here with the same assertions. */
import { describe, expect, it } from "vitest";
import { createQuotaFallbackDocument } from "./fallback-document";

const transcript = `[00:00:01] Priya: We need to share the revised proposal with the member companies by tomorrow.
[00:00:08] Aarav: The estimated attendance is 120 people.
[00:00:14] Priya: Is the venue available next week?
[00:00:20] Aarav: We agreed to review the compliance requirements this week.`;

describe("quota-safe fallback document (from the original app)", () => {
  it("quota fallback minutes remain traceable to timestamped statements", () => {
    const document = createQuotaFallbackDocument({
      documentType: "minutes",
      transcript,
      metadata: { filename: "member-meeting.m4a", durationLabel: "00:01:00", dominantLanguages: "English" },
    });
    expect(document).toMatch(/MCCIA MEETING MINUTES/);
    expect(document).toMatch(/Priya, Aarav/);
    expect(document).toMatch(/\[00:00:01\] Priya/);
    expect(document).toMatch(/tomorrow/);
    expect(document).not.toMatch(/by explaining/);
    expect(document).not.toMatch(/John|Pune/);
  });

  it("quota fallback omits call setup chatter from agenda and open questions", () => {
    const document = createQuotaFallbackDocument({
      documentType: "minutes",
      transcript: `[00:00:01] MCCIA: Can you hear us?\n[00:00:05] MCCIA: We need to review the customer data report.`,
      metadata: { filename: "consultation.fireflies.json" },
    });
    expect(document).not.toMatch(/AGENDA \/ TOPICS DISCUSSED\n- \[00:00:01\]/);
    expect(document).toMatch(/MCCIA Meeting — consultation/);
    expect(document).not.toMatch(/consultation\.fireflies/);
  });

  it("quota fallback report includes the exact full transcript", () => {
    const document = createQuotaFallbackDocument({ documentType: "report", transcript, metadata: {} });
    expect(document).toMatch(/Appendix: Full Transcript/);
    expect(document.endsWith(transcript)).toBe(true);
  });
});
