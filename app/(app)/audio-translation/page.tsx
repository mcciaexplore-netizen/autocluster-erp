import type { Metadata } from "next";

/** Like every page in the app (each sits in the signed-in frame), it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Audio Translation" };

/**
 * Audio Translation is the MCCIA Documentation Agent, copied into ERP1 as it is: the same screens, the same
 * three steps (Intake, Review, Document), the same buttons. It runs in its own frame because it brings its own
 * stylesheet, top bar, pop-ups and full-screen "working" overlay, which only look and behave right in a window
 * of their own. The frame is as tall as the screen, and the screen inside it scrolls like the original did.
 * Same address as the app, so the sign-in carries over; the microphone and clipboard are allowed for the recorder and "Copy".
 */
export default function AudioTranslationPage() {
  return (
    <iframe
      src="/audio-translation-app/index.html"
      title="Audio Translation"
      allow="microphone; clipboard-write"
      className="block h-[calc(100dvh-13rem)] min-h-[34rem] w-full rounded-2xl border bg-white md:h-[calc(100dvh-9rem)]"
    />
  );
}
