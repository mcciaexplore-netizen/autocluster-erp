"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useToast } from "@/components/recruitment/host/Toast";
import type { ActionResult } from "@/lib/recruitment/dal";

/** Runs a server action: a toast with its message or error, then the page redraws. Returns the result for callers that need its data. */
export function useAct() {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const act = <T,>(fn: () => Promise<ActionResult<T>>, opts: { done?: string; after?: (data: T) => void } = {}) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      const msg = opts.done ?? r.message;
      if (msg) toast.success(msg);
      opts.after?.(r.data);
      router.refresh();
    });
  return { pending, act };
}
