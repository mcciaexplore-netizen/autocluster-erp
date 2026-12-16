"use client";

import { ImageIcon, ImagePlus, Trash2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { HALL_IMAGE_MAX_BYTES, HALL_IMAGE_TYPES } from "@/lib/venues/hall-photos";
import { cn } from "@/lib/utils";
import { shrinkImage } from "./shrink-image";

/** A hall's photo, or a plain placeholder when it has none. */
export function HallPhoto({ src, name, className }: { src: string | null; name: string; className?: string }) {
  return (
    <div className={cn("relative overflow-hidden bg-secondary", className)}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- photos are served by the app itself (public folder or /api), already sized
        <img src={src} alt={`${name}`} loading="lazy" decoding="async" className="size-full object-cover" />
      ) : (
        <div className="grid size-full place-items-center text-muted-foreground" aria-label={`No photo of ${name}`}>
          <ImageIcon className="size-8" aria-hidden />
        </div>
      )}
    </div>
  );
}

/** What the person decided about the photo in the Add / Change hall form; applied when they save. */
export type PhotoChange = { kind: "none" } | { kind: "upload"; file: File } | { kind: "remove" };

/**
 * The photo field of the Add / Change hall form: shows the photo now, lets the person pick another one (shrunk in the
 * browser), or go back to the website's photo. Nothing is sent until the form is saved.
 */
export function HallPhotoPicker({ name, current, hasUpload, hasWebsitePhoto, change, onChange }: { name: string; current: string | null; hasUpload: boolean; hasWebsitePhoto: boolean; change: PhotoChange; onChange: (c: PhotoChange) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The preview address is made when a photo is picked (not in an effect) and let go of when replaced or on leaving.
  const previewRef = useRef<string | null>(null);
  useEffect(() => () => { if (previewRef.current) URL.revokeObjectURL(previewRef.current); }, []);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    if (!(HALL_IMAGE_TYPES as readonly string[]).includes(file.type)) return setProblem("Please choose a JPG, PNG or WebP photo.");
    setBusy(true);
    const small = await shrinkImage(file);
    setBusy(false);
    if (small.size > HALL_IMAGE_MAX_BYTES) return setProblem("This photo is too large. Please choose a smaller one.");
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = URL.createObjectURL(small);
    setPreview(previewRef.current);
    onChange({ kind: "upload", file: small });
  };

  const shown = change.kind === "upload" ? preview : change.kind === "remove" ? null : current;
  const removing = change.kind === "remove";

  return (
    <div className="flex flex-col gap-2">
      <p className="text-base font-medium">Photo</p>
      <HallPhoto src={removing ? null : shown} name={name || "the hall"} className="aspect-[16/9] w-full rounded-xl border" />
      <input ref={input} id="hall-photo" type="file" accept={HALL_IMAGE_TYPES.join(",")} className="sr-only" onChange={(e) => void pick(e.target.files?.[0]).then(() => input.current && (input.current.value = ""))} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
          <ImagePlus aria-hidden /> {busy ? "Preparing…" : current || change.kind === "upload" ? "Change photo" : "Add photo"}
        </Button>
        {change.kind === "upload" || removing ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ kind: "none" })}>
            <Undo2 aria-hidden /> Keep the photo it has
          </Button>
        ) : null}
        {hasUpload && change.kind === "none" ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ kind: "remove" })}>
            <Trash2 aria-hidden /> {hasWebsitePhoto ? "Use the website's photo" : "Remove photo"}
          </Button>
        ) : null}
      </div>
      <p className={cn("text-sm", problem ? "text-destructive" : "text-muted-foreground")} role={problem ? "alert" : undefined}>
        {problem ?? (removing ? (hasWebsitePhoto ? "The website's photo will be shown after you save." : "The photo will be removed after you save.") : "JPG, PNG or WebP. Big photos are made smaller automatically. Saved when you save the hall.")}
      </p>
    </div>
  );
}

/** Sends the chosen photo change for a saved hall. Returns an error text, or null when all went well. */
export async function applyPhotoChange(hallId: string, change: PhotoChange): Promise<string | null> {
  if (change.kind === "none") return null;
  try {
    const res =
      change.kind === "upload"
        ? await fetch(`/api/venues/halls/${hallId}/image`, { method: "POST", body: (() => { const f = new FormData(); f.set("file", change.file); return f; })() })
        : await fetch(`/api/venues/halls/${hallId}/image`, { method: "DELETE" });
    if (res.ok) return null;
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    return body?.error ?? "The photo could not be saved. Please try again.";
  } catch {
    return "The photo could not be sent. Please check the connection and try again.";
  }
}
