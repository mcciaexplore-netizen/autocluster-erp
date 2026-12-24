"use client";

import { Printer } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/**
 * Prints a PDF the server draws (the same file the PDF button gives), not the form on the screen. The file is fetched with the person's own
 * sign-in, so the server makes the same permission check as for the PDF button and says in plain words when it refuses; it is then put in
 * a hidden frame and the browser's print dialog is opened for that frame. If the browser will not print a frame, the PDF opens in a new
 * tab, where it can be printed from the viewer.
 */
export function PrintPdfButton({ href, label = "Print", guard }: { href: string; label?: string; guard?: () => string | null }) {
  const [busy, setBusy] = useState(false);

  async function print() {
    // A reason not to print yet (for instance, changes on the screen that are not saved): said in words, nothing is fetched.
    const stop = guard?.();
    if (stop) return void toast.error(stop);
    setBusy(true);
    try {
      const res = await fetch(href, { cache: "no-store" });
      if (!res.ok) {
        const said = (await res.text()).trim();
        let message = said;
        try {
          message = String(JSON.parse(said).error ?? said); // the server answers a refusal as {"error": "..."}
        } catch {
          // plain text already
        }
        toast.error(message || "The report could not be printed.");
        return;
      }
      const url = URL.createObjectURL(await res.blob());
      const frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
      frame.onload = () => {
        try {
          frame.contentWindow?.focus();
          frame.contentWindow?.print();
        } catch {
          window.open(url, "_blank");
        }
      };
      frame.src = url;
      document.body.appendChild(frame);
      // The address and the frame are dropped after a while (the print dialog keeps the page for as long as it is open).
      setTimeout(() => {
        frame.remove();
        URL.revokeObjectURL(url);
      }, 10 * 60_000);
    } catch {
      toast.error("The report could not be printed. Please try the PDF button.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={print}>
      <Printer className="size-4" aria-hidden /> {busy ? "Preparing…" : label}
    </Button>
  );
}
