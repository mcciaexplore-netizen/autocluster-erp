"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { buildPageDocument, PAGE_FRAME_SANDBOX } from "@/lib/events/page-document";
import { cn } from "@/lib/utils";

/**
 * Shows the page of an event exactly as visitors get it, in a frame that runs no scripts (so nothing in the page can
 * reach the ERP around it), as tall as the page, so the screen scrolls once. Used by the editor's preview, the live
 * preview beside the code, and the public event page.
 */
export function PageFrame({ html, minHeight = 120, className, title = "Event page" }: { html: string; minHeight?: number; className?: string; title?: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(minHeight);
  const srcDoc = useMemo(() => buildPageDocument(html), [html]);

  useEffect(() => {
    const f = ref.current;
    if (!f) return;
    let ro: ResizeObserver | undefined;
    const fit = () => {
      const body = f.contentDocument?.body;
      if (body) setHeight(Math.max(minHeight, Math.ceil(body.getBoundingClientRect().height) + 2));
    };
    const setup = () => {
      const d = f.contentDocument;
      if (!d?.body) return;
      ro?.disconnect();
      ro = new ResizeObserver(fit);
      ro.observe(d.body);
      d.querySelectorAll("img").forEach((img) => img.addEventListener("load", fit));
      fit();
    };
    // The frame may already have loaded before this ran (it is part of the page the server sent).
    if (f.contentDocument?.readyState === "complete") setup();
    f.addEventListener("load", setup);
    return () => {
      f.removeEventListener("load", setup);
      ro?.disconnect();
    };
  }, [srcDoc, minHeight]);

  return <iframe ref={ref} title={title} srcDoc={srcDoc} sandbox={PAGE_FRAME_SANDBOX} style={{ height }} className={cn("block w-full border-0 bg-white", className)} />;
}
