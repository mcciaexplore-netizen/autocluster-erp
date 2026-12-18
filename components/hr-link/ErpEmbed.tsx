"use client";
import { EMBED_FRAME_NAME } from "./embed";

/**
 * An ERP1 page inside HR Studio: the same page, in a same-origin frame that ERP1's frame recognises by its name (embed.ts) and strips of its own
 * header and menus. A fixed height with its own scrolling keeps the module's dialogs on screen. The link below opens the same page on its own.
 */
export default function ErpEmbed({ src, title }: { src: string; title: string }) {
  return (
    <div className="space-y-2">
      <iframe name={EMBED_FRAME_NAME} src={src} title={title} className="block w-full rounded-2xl border bg-card" style={{ height: "max(36rem, calc(100dvh - 11rem))" }} />
      <p className="text-right text-xs text-muted-foreground">
        <a href={src} target="_blank" rel="noopener" className="underline">
          Open {title} in its own page
        </a>
      </p>
    </div>
  );
}
