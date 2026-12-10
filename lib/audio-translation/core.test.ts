/** The original app's test/core.test.js, run here with the same assertions (node:test became vitest). */
import { describe, expect, it } from "vitest";
import { combineGroqTranscriptions, extractGeminiText, extractResponseText, firefliesTranscriptId, formatTimestamp, normalizeFirefliesTranscript, normalizeGeminiTranscription, normalizeLongAudioTranscript, normalizeTranscription, safeDownloadName, splitTranscriptForModel } from "./core";

describe("core (from the original app)", () => {
  it("formatTimestamp produces full HH:MM:SS timestamps", () => {
    expect(formatTimestamp(0)).toBe("00:00:00");
    expect(formatTimestamp(3723.9)).toBe("01:02:03");
    expect(formatTimestamp(-10)).toBe("00:00:00");
  });

  it("normalizeTranscription maps source speakers in first-seen order", () => {
    const result = normalizeTranscription({
      duration: 8.4,
      text: "नमस्ते. Q3 budget approve किया.",
      segments: [
        { start: 0.2, end: 2.1, speaker: "A", text: "नमस्ते." },
        { start: 2.4, end: 8.4, speaker: "B", text: "Q3 budget approve किया." },
      ],
    });

    expect(result.speakerCount).toBe(2);
    expect(result.speakers).toEqual(["Speaker 1", "Speaker 2"]);
    expect(result.text).toMatch(/^\[00:00:00\] Speaker 1: नमस्ते\./);
    expect(result.text).toMatch(/Speaker 2: Q3 budget approve किया\./);
    expect(result.durationLabel).toBe("00:00:08");
  });

  it("extractResponseText handles REST Responses API output", () => {
    expect(extractResponseText({ output_text: "Direct" })).toBe("Direct");
    expect(extractResponseText({ output: [{ type: "message", content: [{ type: "output_text", text: "Nested" }] }] })).toBe("Nested");
  });

  it("normalizeGeminiTranscription maps annotated speaker turns", () => {
    const result = normalizeGeminiTranscription({
      candidates: [{ content: { parts: [
        { audioTranscription: { speakerLabel: "spk_1", languageCode: "hi-IN", words: [
          { word: "नमस्ते", startOffset: "0.100s", endOffset: "0.500s" },
          { word: "Aarushi", startOffset: "0.600s", endOffset: "1.000s" },
        ] } },
        { audioTranscription: { speakerLabel: "spk_2", languageCode: "en-IN", words: [
          { word: "Hello", startOffset: "1.200s", endOffset: "1.600s" },
          { word: ".", startOffset: "1.600s", endOffset: "1.700s" },
        ] } },
      ] } }],
    });

    expect(result.speakerCount).toBe(2);
    expect(result.text).toMatch(/Speaker 1: नमस्ते Aarushi/);
    expect(result.text).toMatch(/Speaker 2: Hello\./);
    expect(result.detectedLanguages).toEqual(["hi-IN", "en-IN"]);
  });

  it("extractGeminiText joins model text parts", () => {
    expect(extractGeminiText({ candidates: [{ content: { parts: [{ text: "One" }, { text: "Two" }] } }] })).toBe("One\nTwo");
  });

  it("combineGroqTranscriptions offsets timestamps across audio chunks", () => {
    const result = combineGroqTranscriptions([
      { language: "en", text: "First", segments: [{ start: 2, end: 5, text: "First" }] },
      { language: "hi", text: "दूसरा", segments: [{ start: 1, end: 4, text: "दूसरा" }] },
    ], 900, 1800);

    expect(result.text).toBe("[00:00:02] Speaker 1: First\n[00:15:01] Speaker 1: दूसरा");
    expect(result.durationLabel).toBe("00:30:00");
    expect(result.detectedLanguages).toEqual(["en", "hi"]);
    expect(result.speakerCount).toBe(1);
  });

  it("firefliesTranscriptId reads Fireflies view links safely", () => {
    expect(firefliesTranscriptId("https://app.fireflies.ai/view/Weekly-Sync::abc_DEF-123")).toBe("abc_DEF-123");
    expect(firefliesTranscriptId("https://example.com/view/Weekly-Sync::abc_DEF-123")).toBe("");
  });

  it("normalizeFirefliesTranscript preserves named speakers and timestamps", () => {
    const result = normalizeFirefliesTranscript({
      title: "Committee review",
      sentences: [
        { index: 1, speaker_name: "Priya", start_time: "2.5", end_time: "7.5", text: "नमस्ते everyone." },
        { index: 2, speaker_name: "Aarushi", start_time: "8", end_time: "12", text: "Let us begin." },
      ],
    });
    expect(result.title).toBe("Committee review");
    expect(result.durationLabel).toBe("00:00:12");
    expect(result.speakers).toEqual(["Priya", "Aarushi"]);
    expect(result.text).toMatch(/\[00:00:02\] Priya: नमस्ते everyone\./);
  });

  it("normalizeLongAudioTranscript preserves timestamped speaker turns", () => {
    const result = normalizeLongAudioTranscript("[00:00:03] Speaker 1: नमस्ते Aarushi\n[01:02:04] Speaker 2: Q3 budget approve किया.", 5400);
    expect(result.durationLabel).toBe("01:30:00");
    expect(result.speakerCount).toBe(2);
    expect(result.segments[1].start).toBe(3724);
    expect(result.plainText).toMatch(/Q3 budget approve किया/);
  });

  it("safeDownloadName removes unsafe filename characters", () => {
    expect(safeDownloadName("Meeting: Pune / Q3")).toBe("meeting-pune-q3.md");
  });

  it("splitTranscriptForModel keeps long transcripts within the model batch size", () => {
    const transcript = Array.from({ length: 200 }, (_, index) => `[00:00:${String(index % 60).padStart(2, "0")}] Speaker 1: Discussion item ${index}.`).join("\n");
    const chunks = splitTranscriptForModel(transcript, 2_000);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk: string) => chunk.length <= 2_000)).toBe(true);
    expect(chunks.join("\n").replace(/\s+/g, " ")).toBe(transcript.replace(/\s+/g, " "));
  });
});
