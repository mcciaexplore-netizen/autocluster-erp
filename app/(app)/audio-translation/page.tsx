import type { Metadata } from "next";

/** Like every page in the app (each sits in the signed-in frame), it blocks on the server: no instant-navigation validation. */
export const instant = false;

export const metadata: Metadata = { title: "Audio Translation" };

/**
 * Audio Translation is the MCCIA Documentation Agent (same three steps: Intake, Review, Document; same buttons;
 * same server logic), shown in ERP1's own look: ERP fonts, colours, page title, buttons, inputs and cards (see
 * public/audio-translation-app/theme.css and styles.css). It runs in a frame because it is a complete screen of
 * its own with a pop-up, a full-card "working" overlay and messages that need a window of their own.
 *
 * The frame has no border or background and fills the space under the top bar, edge to edge of the content area
 * (the negative margins cancel the content area's padding; the screen inside puts the same padding back), so it
 * reads as an ordinary ERP page whose content scrolls. On a phone it stops above the bottom menu.
 * Same address as the app, so the sign-in carries over; the microphone and clipboard are allowed for the
 * recorder and "Copy".
 */
export default function AudioTranslationPage() {
  return (
    <iframe
      src="/audio-translation-app/index.html"
      title="Audio Translation"
      allow="microphone; clipboard-write"
      className="-mx-4 -mt-6 -mb-28 block h-[calc(100dvh-8.25rem-env(safe-area-inset-bottom))] min-h-[28rem] w-[calc(100%+2rem)] max-w-none border-0 bg-transparent md:-mx-8 md:-mt-8 md:-mb-12 md:h-[calc(100dvh-4rem)] md:w-[calc(100%+4rem)]"
    />
  );
}
