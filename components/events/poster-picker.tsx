"use client";

import { ImagePlus, Trash2 } from "lucide-react";
import { useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { POSTER_MAX_BYTES } from "@/lib/events/poster";

const MAX_SIDE = 1280;
const ACCEPT = "image/png,image/jpeg,image/webp";

/** Makes the chosen picture small enough to keep: at most 1280 pixels on a side, saved as JPEG, under the poster size limit. */
async function toPosterDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#ffffff"; // a PNG with see-through parts would otherwise turn black as JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const q of [0.88, 0.8, 0.7, 0.6, 0.5]) {
    const url = canvas.toDataURL("image/jpeg", q);
    // base64 text is 4/3 of the picture's own size
    if ((url.length - url.indexOf(",") - 1) * 0.75 <= POSTER_MAX_BYTES) return url;
  }
  throw new Error("too large");
}

/**
 * Choose the event's poster from this computer (it is made small here, before it is sent). \`src\` is the picture now shown
 * (a picture chosen or already uploaded); null when there is none.
 */
export function PosterPicker({ src, onPick, onRemove }: { src: string | null; onPick: (dataUrl: string) => void; onRemove: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap items-center gap-4">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="The chosen poster" className="h-24 w-40 rounded-lg border object-cover" />
      ) : (
        <div className="flex h-24 w-40 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">No picture</div>
      )}
      <div className="flex flex-col items-start gap-2">
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          aria-label="Choose the poster picture"
          onChange={async (ev) => {
            const f = ev.target.files?.[0];
            ev.target.value = "";
            if (!f) return;
            if (!ACCEPT.split(",").includes(f.type)) return void toast.error("Please choose a JPEG, PNG or WebP picture.");
            if (f.size > 15 * 1024 * 1024) return void toast.error("That picture is very large. Please choose one under 15 MB.");
            try {
              onPick(await toPosterDataUrl(f));
            } catch {
              toast.error("That picture could not be used. Try a smaller or different picture.");
            }
          }}
        />
        <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
          <ImagePlus aria-hidden /> {src ? "Change picture" : "Choose picture"}
        </Button>
        {src ? (
          <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
            <Trash2 aria-hidden /> Remove picture
          </Button>
        ) : null}
      </div>
    </div>
  );
}
