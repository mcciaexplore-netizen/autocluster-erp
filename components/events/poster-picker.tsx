"use client";

import { Crop, ImagePlus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { PosterAdjuster, type AdjustSettings } from "@/components/events/poster-adjuster";
import { toWorkImage, type WorkImage } from "@/components/events/poster-image";
import { Button } from "@/components/ui/button";

const ACCEPT = "image/png,image/jpeg,image/webp";

/**
 * Choose the event's photo from this computer. After choosing, an "Adjust the photo" window opens: staff move and zoom the picture inside
 * the 16:9 frame the website's card shows (or show the whole picture), and the finished 1280 x 720 picture is what is kept. `src` is the
 * picture now shown (one chosen here or already uploaded); null when there is none. "Adjust photo" opens the window again, from the
 * original picture while it is still in this form, otherwise from the stored one.
 */
export function PosterPicker({ src, onPick, onRemove }: { src: string | null; onPick: (dataUrl: string) => void; onRemove: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // `kept`: the original of the picture that is shown now and how it was set, so "Adjust photo" starts where staff left off.
  // `draft`: what the open window is working on; it only becomes `kept` when staff press "Use this photo" (Cancel drops it).
  type Pic = { work: WorkImage; settings: AdjustSettings | null };
  const [kept, setKept] = useState<Pic | null>(null);
  const [draft, setDraft] = useState<Pic | null>(null);

  const startWith = async (source: Blob | string) => {
    setBusy(true);
    try {
      setDraft({ work: await toWorkImage(source), settings: null });
      setOpen(true);
    } catch {
      toast.error("That picture could not be used. Try a smaller or different picture.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-4">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="The chosen photo" className="aspect-video w-40 rounded-lg border object-cover" />
      ) : (
        <div className="flex aspect-video w-40 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">No picture</div>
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
            await startWith(f);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
            <ImagePlus aria-hidden /> {src ? "Change picture" : "Choose picture"}
          </Button>
          {src ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                if (kept) {
                  setDraft(kept);
                  setOpen(true);
                } else void startWith(src);
              }}
            >
              <Crop aria-hidden /> Adjust photo
            </Button>
          ) : null}
        </div>
        {src ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setKept(null);
              onRemove();
            }}
          >
            <Trash2 aria-hidden /> Remove picture
          </Button>
        ) : null}
      </div>
      <PosterAdjuster
        work={draft?.work ?? null}
        open={open}
        onOpenChange={setOpen}
        initial={draft?.settings ?? null}
        onUse={(dataUrl, s) => {
          if (draft) setKept({ work: draft.work, settings: s });
          onPick(dataUrl);
          setOpen(false);
        }}
      />
    </div>
  );
}
