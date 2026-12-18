"use client";

import { ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { drawPoster, exportPoster, type WorkImage } from "@/components/events/poster-image";
import {
  DEFAULT_POSTER_BACKGROUND,
  POSTER_BACKGROUNDS,
  POSTER_H,
  POSTER_W,
  fillFrame,
  initialAdjust,
  normalise,
  panBy,
  showsBackground,
  sliderFromZoom,
  wholePicture,
  zoomFromSlider,
  zoomTo,
  type PosterAdjust,
} from "@/lib/events/poster-adjust";

export interface AdjustSettings {
  adjust: PosterAdjust;
  background: string;
}

/**
 * "Adjust the photo": the chosen picture inside a 16:9 frame, which is exactly what the event's card on the website shows. Staff drag the
 * picture to move it, zoom with the slider, or choose to show the whole picture with a plain background round it. "Use this photo" makes
 * the finished 1280 x 720 picture. The window is opened by components/events/poster-picker.tsx.
 */
export function PosterAdjuster({
  work,
  open,
  onOpenChange,
  initial,
  onUse,
}: {
  work: WorkImage | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The settings last used for this same picture, if any. */
  initial: AdjustSettings | null;
  onUse: (dataUrl: string, settings: AdjustSettings) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Adjust the photo</DialogTitle>
          <DialogDescription>Drag the picture to move it. What is inside the frame is exactly what the event&apos;s card on the website shows.</DialogDescription>
        </DialogHeader>
        {work ? <AdjustBody work={work} initial={initial} onCancel={() => onOpenChange(false)} onUse={onUse} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function AdjustBody({ work, initial, onCancel, onUse }: { work: WorkImage; initial: AdjustSettings | null; onCancel: () => void; onUse: (dataUrl: string, s: AdjustSettings) => void }) {
  const { width: iw, height: ih } = work;
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [adjust, setAdjust] = useState<PosterAdjust>(() => normalise(iw, ih, initial?.adjust ?? initialAdjust(iw, ih)));
  const [background, setBackground] = useState(initial?.background ?? DEFAULT_POSTER_BACKGROUND);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (ctx) drawPoster(ctx, work, adjust, background);
  }, [work, adjust, background]);

  const move = (dx: number, dy: number) => setAdjust((a) => panBy(iw, ih, a, dx, dy));
  const zoomBy = (factor: number) => setAdjust((a) => zoomTo(iw, ih, a, a.zoom * factor));
  const bars = showsBackground(iw, ih, adjust);
  const centred = Math.abs(adjust.cx - 0.5) < 1e-6 && Math.abs(adjust.cy - 0.5) < 1e-6;
  const isWhole = centred && Math.abs(adjust.zoom - 1) < 1e-6;
  const isFilled = centred && Math.abs(adjust.zoom - fillFrame(iw, ih).zoom) < 1e-6;

  const use = () => {
    try {
      onUse(exportPoster(work, adjust, background), { adjust, background });
    } catch {
      toast.error("That picture could not be used. Try a smaller or different picture.");
    }
  };

  return (
    <>
      <div className="flex flex-col gap-4">
        <canvas
          ref={canvas}
          width={POSTER_W}
          height={POSTER_H}
          role="img"
          tabIndex={0}
          aria-label="The photo as the card will show it. Drag to move it. Arrow keys move it, plus and minus zoom."
          className="aspect-video w-full cursor-grab touch-none rounded-lg border bg-muted select-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none active:cursor-grabbing"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            const from = drag.current;
            if (!from) return;
            const k = POSTER_W / e.currentTarget.getBoundingClientRect().width; // screen pixels to frame units
            const dx = (e.clientX - from.x) * k;
            const dy = (e.clientY - from.y) * k;
            drag.current = { x: e.clientX, y: e.clientY };
            move(dx, dy);
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={(e) => {
            const step = 24;
            const keys: Record<string, () => void> = {
              ArrowLeft: () => move(-step, 0),
              ArrowRight: () => move(step, 0),
              ArrowUp: () => move(0, -step),
              ArrowDown: () => move(0, step),
              "+": () => zoomBy(1.1),
              "=": () => zoomBy(1.1),
              "-": () => zoomBy(1 / 1.1),
            };
            const act = keys[e.key];
            if (act) {
              e.preventDefault();
              act();
            }
          }}
        />

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.15)}>
            <ZoomOut aria-hidden />
          </Button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={sliderFromZoom(iw, ih, adjust.zoom)}
            onChange={(e) => setAdjust((a) => zoomTo(iw, ih, a, zoomFromSlider(iw, ih, Number(e.target.value))))}
            aria-label="Zoom"
            className="h-2 min-w-40 flex-1 cursor-pointer accent-primary"
          />
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => zoomBy(1.15)}>
            <ZoomIn aria-hidden />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" aria-pressed={isWhole} className={isWhole ? "border-primary bg-primary/10 text-primary" : ""} onClick={() => setAdjust(wholePicture())}>
            Show the whole picture
          </Button>
          <Button type="button" variant="outline" size="sm" aria-pressed={isFilled} className={isFilled ? "border-primary bg-primary/10 text-primary" : ""} onClick={() => setAdjust(fillFrame(iw, ih))}>
            Fill the card
          </Button>
        </div>

        {bars ? (
          <div role="radiogroup" aria-label="Background round the picture" className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">Background</span>
            {POSTER_BACKGROUNDS.map((b) => (
              <button
                key={b.value}
                type="button"
                role="radio"
                aria-checked={background === b.value}
                aria-label={b.name}
                title={b.name}
                onClick={() => setBackground(b.value)}
                style={{ backgroundColor: b.value }}
                className="size-8 rounded-full border-2 border-border focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none aria-checked:border-primary aria-checked:ring-2 aria-checked:ring-primary/40"
              />
            ))}
          </div>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" onClick={use}>
          Use this photo
        </Button>
      </DialogFooter>
    </>
  );
}
