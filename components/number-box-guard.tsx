"use client";

import { useEffect } from "react";

/**
 * The browser's own number boxes accept "1e1" (10) and "+5". A person never means that in a money, percentage or quantity box, so those letters and
 * signs are not let in, on every page (Issue #118). A minus stays: a few boxes, like a leave adjustment, need it. The server still checks every value.
 */
export function NumberBoxGuard() {
  useEffect(() => {
    const stop = (e: Event) => {
      const box = e.target;
      if (!(box instanceof HTMLInputElement) || box.type !== "number") return;
      const typed = e instanceof InputEvent ? (e.data ?? e.dataTransfer?.getData("text") ?? "") : "";
      if (/[eE+]/.test(typed)) e.preventDefault();
    };
    document.addEventListener("beforeinput", stop, true);
    return () => document.removeEventListener("beforeinput", stop, true);
  }, []);
  return null;
}
